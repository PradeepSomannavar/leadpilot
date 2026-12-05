/**
 * POST /api/v1/proposals/[id]/revise — D4. Creates v2 as a DRAFT from a SENT
 * proposal:
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { resolverItensDaProposta } from "@/lib/propostas/itens";
import { decidirRevisao } from "@/lib/propostas/versao";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { sePropostasDesligadas } from "@/lib/propostas/porta";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ motivo: z.string().max(1000).optional() });

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;
  const parsedBody = bodySchema.safeParse(await req.json().catch(() => ({})));
  const motivo = parsedBody.success ? (parsedBody.data.motivo ?? null) : null;
  const admin = createAdminClient();

  const { data: proposal } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });

  let decisao;
  try {
    decisao = decidirRevisao(proposal as never);
  } catch {
    return fail("proposal_context_stale", t("This proposal can't be revised in this state."), 409, { requestId });
  }

  const { data: v1Items } = await admin
    .from("crm_proposal_items")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id)
    .order("position");

  // Important C4 review finding: copying `preco_unitario_cents` from v1 without
  // using the single resolver (C3, D5) reintroduced the same class of bug.
  const resolvido = await resolverItensDaProposta(
    admin,
    authz.org.orgId,
    (v1Items ?? []).map((it) => ({
      product_id: it.product_id,
      descricao: it.descricao,
      quantidade: it.quantidade,
      preco_unitario_cents: it.preco_unitario_cents,
      desconto_cents: it.desconto_cents,
      position: it.position,
    })),
    // D11 — v2 inherits v1's currency (saved in the INSERT below); reject an
    // item if its catalog product has changed currency since v1.
    proposal.moeda,
  );
  if (!resolvido.ok) {
    return fail("validation_failed", t(resolvido.motivo), 422, { requestId });
  }

  // §5.3 — v2 counts as the deal's open draft. If another open draft already
  // exists for any reason (from a different version chain), reject it.
  const { data: newProposal, error: newProposalError } = await admin
    .from("crm_proposals")
    .insert({
      organization_id: authz.org.orgId,
      lead_id: proposal.lead_id,
      contact_id: proposal.contact_id,
      conversation_id: proposal.conversation_id,
      titulo: proposal.titulo,
      condicoes: proposal.condicoes,
      valid_until: proposal.valid_until,
      total_cents: resolvido.totalCents,
      pricing_status: resolvido.pricingStatus,
      moeda: proposal.moeda,
      status: "rascunho",
      numero: decisao.herdaNumero,
      ano: decisao.herdaAno,
      versao: decisao.novaVersao,
      substitui_id: decisao.substituiId,
      template_slug: proposal.template_slug,
      template_version: proposal.template_version,
      template_snapshot: proposal.template_snapshot,
      briefing_json: proposal.briefing_json,
      secoes_editadas: proposal.secoes_editadas,
      version_reason: motivo,
    })
    .select("id")
    .single();
  if (newProposalError) {
    if ((newProposalError as { code?: string }).code === "23505") {
      return fail("validation_failed", t("This deal already has an open proposal draft."), 409, { requestId });
    }
    return fail("internal_error", t("Failed to create the revision."), 500, { requestId });
  }
  if (!newProposal) return fail("internal_error", t("Failed to create the revision."), 500, { requestId });

  if (resolvido.itens.length > 0) {
    const { error: itemsError } = await admin.from("crm_proposal_items").insert(
      resolvido.itens.map((it) => ({
        proposal_id: newProposal.id,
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
      // v2 was created without its items, so discard it; v1 remains `enviada`
      // (D3: do not replace a version chain with an empty v2).
      await admin.from("crm_proposals").delete().eq("organization_id", authz.org.orgId).eq("id", newProposal.id);
      return fail("internal_error", t("Failed to copy the revision's items."), 500, { requestId });
    }
  }

  void audit({
    action: "proposal.revised",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: newProposal.id,
    requestId,
    metadata: { substitui_id: decisao.substituiId },
  });

  return ok({ id: newProposal.id }, { requestId, status: 201 });
}
