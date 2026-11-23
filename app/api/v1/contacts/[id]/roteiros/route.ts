/**
 * GET /api/v1/contacts/[id]/roteiros — what customer service scripts collected
 * from this contact, for the record and conversation panel (any member).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { CandidatoAoNegocio } from "@/lib/followup/negocio-do-roteiro";
import { montarRoteirosDoContato, type LinhaDoRoteiro } from "@/lib/followup/roteiros-do-contato";
import { traduzir } from "@/lib/i18n/dicionario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type EnrollmentRow = {
  id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  followup_flow_pointers: { name: string; surface: string } | { name: string; surface: string }[] | null;
  followup_flow_versions: { graph: unknown } | { graph: unknown }[] | null;
};

function firstOrSingle<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await requireRole("viewer", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  if (!(await moduloLigado(createAdminClient(), "fluxos_atendimento"))) {
    return fail("not_found", t("Resource not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, custom_fields, is_anonymized")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (contactError) return fail("internal_error", contactError.message, 500, { requestId });
  if (!contact) return fail("not_found", t("Contact not found."), 404, { requestId });
  // Anonymized: answers were erased, and what remains (script name and dates)
  // is the history of someone who asked to leave.
  if (contact.is_anonymized) return ok([], { requestId });

  const { data, error } = await supabase
    .from("followup_enrollments")
    .select(
      "id, status, started_at, completed_at, followup_flow_pointers!inner(name, surface), followup_flow_versions(graph)",
    )
    .eq("organization_id", authz.org.orgId)
    .eq("contact_id", id)
    .eq("followup_flow_pointers.surface", "atendimento")
    .order("started_at", { ascending: false })
    .limit(20);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const scriptRows: LinhaDoRoteiro[] = ((data ?? []) as unknown as EnrollmentRow[]).flatMap((r) => {
    const pointer = firstOrSingle(r.followup_flow_pointers);
    const version = firstOrSingle(r.followup_flow_versions);
    if (!pointer || pointer.surface !== "atendimento" || !version) return [];
    return [
      {
        id: r.id,
        status: r.status,
        started_at: r.started_at,
        completed_at: r.completed_at,
        nome: pointer.name,
        graph: version.graph,
      },
    ];
  });

  // Only two reads: each script's established LINK (from the trail that stores
  // its steps) and the contact's OPEN cards.
  const ids = scriptRows.map((l) => l.id);
  const links = new Map<string, string>();
  let cards: CandidatoAoNegocio[] = [];
  let fieldsByLead = new Map<string, unknown>();
  if (ids.length > 0) {
    const { data: events } = await supabase
      .from("followup_enrollment_events")
      .select("enrollment_id, payload")
      .eq("organization_id", authz.org.orgId)
      .eq("event_type", "roteiro_negocio")
      .in("enrollment_id", ids)
      .order("created_at", { ascending: true });
    for (const ev of (events ?? []) as Array<{ enrollment_id: string; payload: { lead_id?: string } }>) {
      // The FIRST link wins. The unique index guarantees only one per run;
      // ordering is just a safety net for the read.
      if (!links.has(ev.enrollment_id) && typeof ev.payload?.lead_id === "string") {
        links.set(ev.enrollment_id, ev.payload.lead_id);
      }
    }

    const { data: leads } = await supabase
      .from("crm_leads")
      .select("id, title, custom_fields")
      .eq("organization_id", authz.org.orgId)
      .eq("contact_id", id)
      .eq("status", "open")
      .order("created_at", { ascending: true });
    const leadRows = (leads ?? []) as Array<{
      id: string;
      title: string | null;
      custom_fields: unknown;
    }>;
    cards = leadRows.map((l) => ({ id: l.id, titulo: l.title ?? null }));
    fieldsByLead = new Map(leadRows.map((l) => [l.id, l.custom_fields ?? {}]));
  }

  const scriptsWithDeals: LinhaDoRoteiro[] = scriptRows.map((l) => {
    const linkId = links.get(l.id) ?? null;
    return {
      ...l,
      // Ask for a SELECTION only in an ACTIVE run. A completed script selects
      // nothing — a new run resolves it again.
      ...(l.status === "coletando" ? { negocio: { vinculoId: linkId, candidatos: cards } } : {}),
      ...(linkId !== null ? { camposDoNegocio: fieldsByLead.get(linkId) ?? {} } : {}),
    };
  });
  return ok(montarRoteirosDoContato(scriptsWithDeals, contact.custom_fields), { requestId });
}
