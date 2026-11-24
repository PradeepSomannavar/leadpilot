/** GET /api/v1/leads/[id]/field-proposals — the deal's proposal QUEUE (issue #3316). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import { settingsDoFunil } from "@/lib/leads/campos-exigidos";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/** A pending proposal, with what REVIEW needs to decide. */
export interface PropostaDeCampoDoNegocio {
  id: string;
  campo: string;
  /** The label the owner gave it in the pipeline; if unavailable, use the key. */
  rotulo: string;
  /** Field type — the screen builds the right input from it. */
  tipo: string | undefined;
  /** Options for a list field, if any. */
  opcoes?: { value: string; label: string }[];
  /** What is on the card NOW (`crm_leads.custom_fields[key]`). */
  valor_atual: unknown;
  /** What the AI read from the document. */
  valor_proposto: unknown;
  /** The document excerpt the value came from — the column that allows review. */
  trecho: string | null;
  /** The document attached to the deal, when the proposal points to one. */
  documento: { id: string; nome: string; url: string } | null;
  proposed_at: string;
  expires_at: string;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: leadId } = await ctx.params;

  // `viewer` read: what the AI read from the document is the SAME information
  // the card already shows to anyone who can see the deal (current value, excerpt, attachment), and …
  const guard = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!guard.ok) return guard.response;
  const t = (texto: string) => traduzir(texto, guard.user.idioma);
  const orgId = guard.org.orgId;

  const supabase = await createClient();
  // Read the SERVER clock once: reading and deciding must be compared against
  // the same instant inside this handler.
  const agora = new Date();

  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id, custom_fields")
    .eq("organization_id", orgId)
    .eq("id", leadId)
    .maybeSingle();

  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

  const settings = await settingsDoFunil(supabase, (lead as { pipeline_id?: string | null }).pipeline_id);
  // DEAL fields (#2791): contact fields live in `contacts.custom_fields`
  // and aren't part of the card — same rule as when the proposal is created.
  const defs = camposPorEscopo(
    camposDoFunil(
      settings && typeof settings === "object" && !Array.isArray(settings)
        ? (settings as Record<string, unknown>)
        : null,
    ),
    "negocio",
  );
  const porChave = new Map(defs.map((d) => [d.key, d]));

  const { data: linhas, error } = await supabase
    .from("lead_field_proposals")
    .select(
      "id, campo, valor_proposto, valor_anterior, trecho, attachment_id, proposed_at, expires_at, " +
        "crm_lead_attachments(id, file_name)",
    )
    .eq("organization_id", orgId)
    .eq("lead_id", leadId)
    .eq("status", "pending")
    // ⏳ `expires_at` MATTERS AT READ TIME (bug measured in #3415: the column existed
    // but nothing checked it, so expired proposals remained eligible on screen).
    // The filter belongs in the DATABASE, not the screen: an expired proposal that hasn't
    // yet been swept must not render, and `>` here is the same
    // condition as `propostaVencida` (expired = `expires_at <= now`).
    .gt("expires_at", agora.toISOString())
    .order("proposed_at", { ascending: true });

  if (error) return fail("internal_error", error.message, 500, { requestId });

  const gravados = ((lead as { custom_fields?: unknown }).custom_fields ??
    {}) as Record<string, unknown>;

  const propostas: PropostaDeCampoDoNegocio[] = (linhas ?? []).map((l) => {
    const linha = l as unknown as {
      id: string;
      campo: string;
      valor_proposto: unknown;
      trecho: string | null;
      attachment_id: string | null;
      proposed_at: string;
      expires_at: string;
      crm_lead_attachments: { id: string; file_name: string } | null;
    };
    const def = porChave.get(linha.campo);
    const anexo = linha.crm_lead_attachments;
    return {
      id: linha.id,
      campo: linha.campo,
      rotulo: def?.label ?? linha.campo,
      tipo: def?.type,
      ...(def?.options ? { opcoes: def.options } : {}),
      valor_atual: gravados[linha.campo] ?? null,
      valor_proposto: linha.valor_proposto,
      trecho: linha.trecho,
      documento: anexo
        ? {
            id: anexo.id,
            nome: anexo.file_name,
            url: `/api/v1/leads/${leadId}/attachments/${anexo.id}/media`,
          }
        : null,
      proposed_at: linha.proposed_at,
      expires_at: linha.expires_at,
    };
  });

  return ok({ propostas }, { requestId });
}
