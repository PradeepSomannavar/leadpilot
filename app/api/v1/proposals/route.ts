/**
 * GET /api/v1/proposals — lists proposals for the active organization.
 * POST /api/v1/proposals — creates a DRAFT.
 */
import { requireSupportWrite } from "@/lib/impersonate/support";
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { resolveProposalItems } from "@/lib/proposals/items";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { resolveProposalDefaults } from "@/lib/proposals/organization-patterns";
import { proposalCreateSchema } from "@/lib/schemas/proposals";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { organizationTimeZone, addDaysInTimeZone } from "@/lib/proposals/date-in-time-zone";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;

  const supabase = await createClient();
  const status = req.nextUrl.searchParams.get("status");
  const leadId = req.nextUrl.searchParams.get("lead_id");
  let q = supabase
    .from("crm_proposals")
    .select("id, lead_id, titulo, status, total_cents, moeda, numero, ano, versao, valid_until, created_at, drafted_by_agent_id")
    .eq("organization_id", authz.org.orgId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (status) q = q.eq("status", status);
  // D10: the deal deletion UI uses this filter to warn about sent proposals
  // before deletion (KanbanCardActions / BulkActionBar).
  if (leadId) q = q.eq("lead_id", leadId);

  const { data, error } = await q;
  if (error) return fail("internal_error", "Could not list proposals.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  // Effect guard: a read-only or already-ended support session cannot create
  // a draft in the customer's organization.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = proposalCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, { requestId, details: parsed.error.flatten() });
  }
  const input = parsed.data;
  const supabase = await createClient();

  // Never trust the body lead_id alone: confirm that it belongs to the active
  // organization BEFORE writing anything linked to it.
  const { data: lead } = await supabase
    .from("crm_leads")
    .select("id, contact_id")
    .eq("organization_id", authz.org.orgId)
    .eq("id", input.lead_id)
    .maybeSingle();
  if (!lead) return fail("not_found", t("Deal not found in this organization."), 404, { requestId });

  // crm_proposals.contact_id is NOT NULL (baseline.sql), while
  // crm_leads.contact_id is optional. A deal without a linked contact would
  // make the INSERT fail with a database error.
  if (!lead.contact_id) {
    return fail(
      "validation_failed",
      t("This deal has no linked contact. Link a contact before creating the proposal."),
      422,
      { requestId },
    );
  }

  // §5.3 — one open draft per deal. Pre-check to provide a clear message.
  const { data: existingDraft } = await supabase
    .from("crm_proposals")
    .select("id")
    .eq("organization_id", authz.org.orgId)
    .eq("lead_id", input.lead_id)
    .eq("status", "rascunho")
    .maybeSingle();
  if (existingDraft) {
    return fail(
      "validation_failed",
      t("This deal already has an open proposal draft. Open it and continue there."),
      409,
      { requestId, details: { rascunho_aberto_id: existingDraft.id } },
    );
  }

  // D11 — proposals use the organization's currency. The resolver rejects
  // catalog items in a different currency; it never converts them.
  const moeda = await organizationCurrency(supabase, authz.org.orgId);
  const resolvido = await resolveProposalItems(supabase, authz.org.orgId, input.itens, moeda);
  if (!resolvido.ok) {
    return fail("validation_failed", t(resolvido.motivo), 422, { requestId });
  }

  const { data: org } = await supabase.from("organizations").select("settings").eq("id", authz.org.orgId).single();
  const defaults = resolveProposalDefaults((org as { settings?: unknown } | null)?.settings);

  let validUntil = input.valid_until;
  if (validUntil === undefined) {
    const timeZone = await organizationTimeZone(supabase, authz.org.orgId);
    validUntil = addDaysInTimeZone(new Date(), defaults.defaultValidDays, timeZone);
  }
  const conditions = input.condicoes ?? defaults.defaultConditions;

  const { data: proposal, error: propErr } = await supabase
    .from("crm_proposals")
    .insert({
      organization_id: authz.org.orgId,
      lead_id: input.lead_id,
      contact_id: lead.contact_id,
      titulo: input.titulo,
      condicoes: conditions,
      valid_until: validUntil ?? null,
      total_cents: resolvido.totalCents,
      pricing_status: resolvido.pricingStatus,
      moeda,
      status: "rascunho",
    })
    .select("id")
    .single();
  if (propErr) {
    // 23505 means the pre-check missed a race (two near-simultaneous clicks).
    // The database's unique index is the final authority.
    if ((propErr as { code?: string }).code === "23505") {
      return fail("validation_failed", t("This deal already has an open proposal draft."), 409, { requestId });
    }
    return fail("internal_error", t("Failed to create the proposal."), 500, { requestId });
  }
  if (!proposal) return fail("internal_error", t("Failed to create the proposal."), 500, { requestId });

  if (resolvido.itens.length > 0) {
    const { error: itemsError } = await supabase.from("crm_proposal_items").insert(
      resolvido.itens.map((it) => ({
        proposal_id: proposal.id,
        organization_id: authz.org.orgId,
        product_id: it.product_id,
        descricao: it.descricao,
        quantidade: it.quantidade,
        preco_unitario_cents: it.preco_unitario_cents,
        desconto_cents: it.desconto_cents,
        position: it.position,
      })),
    );
    if (itemsError) {
      // Without this, the proposal would remain an EMPTY draft, which still
      // occupies the "one draft per deal" constraint after C3.
      await createAdminClient().from("crm_proposals").delete().eq("organization_id", authz.org.orgId).eq("id", proposal.id);
      return fail("internal_error", t("Failed to save the items."), 500, { requestId });
    }
  }

  // Use the closed timeline vocabulary (lib/leads/activity-vocabulary.ts) and
  // canonical writer (lib/leads/activity-emitter.ts).
  await emitLeadActivity(supabase, {
    organizationId: authz.org.orgId,
    leadId: input.lead_id,
    contactId: lead.contact_id,
    type: "proposal_drafted",
    sourceModule: "proposals",
    sourceId: proposal.id,
    actor: { type: "user", id: authz.user.id },
    reason: `Proposal draft created: ${input.titulo}`,
  });

  void audit({
    action: "proposal.drafted",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: proposal.id,
    requestId,
  });

  return ok({ id: proposal.id }, { requestId, status: 201 });
}
