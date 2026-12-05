import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { aplicarMudancas, mudancaSchema, type EstadoDaProposta } from "@/lib/propostas/assistente";
import { resolverItensDaProposta } from "@/lib/propostas/itens";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { sePropostasDesligadas } from "@/lib/propostas/porta";

export const dynamic = "force-dynamic";
const bodySchema = z.object({
  revision: z.number().int().positive(),
  mudancas: z.array(mudancaSchema),
});
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });
  if (parsed.data.mudancas.length === 0) {
    return fail("validation_failed", t("No changes to apply."), 422, { requestId });
  }

  const supabase = await createClient();
  // Consolidated into one query (the original code queried crm_proposals
  // twice); it also retrieves lead_id/contact_id needed later.
  const { data: proposal } = await supabase
    .from("crm_proposals")
    .select("lead_id, contact_id, titulo, condicoes, valid_until, briefing_json, status, revision, moeda")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });
  if (proposal.status !== "rascunho" || proposal.revision !== parsed.data.revision) {
    return fail("proposal_context_stale", t("The proposal changed. Generate the suggestions again."), 409, { requestId });
  }

  const { data: items } = await supabase
    .from("crm_proposal_items")
    .select("id, product_id, descricao, quantidade, preco_unitario_cents, desconto_cents, position")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id)
    .order("position");

  const briefing =
    proposal.briefing_json && typeof proposal.briefing_json === "object" && !Array.isArray(proposal.briefing_json)
      ? (proposal.briefing_json as Record<string, unknown>)
      : {};

  const previousState: EstadoDaProposta = {
    titulo: proposal.titulo,
    condicoes: proposal.condicoes,
    valid_until: proposal.valid_until,
    briefing,
    itens: items ?? [],
  };
  const nextState = aplicarMudancas(previousState, parsed.data.mudancas);

  // C3 (review) — the assistant is another path that writes proposal items,
  // and a catalog item's price must never come from outside the catalog.
  const resolvido = await resolverItensDaProposta(
    supabase,
    authz.org.orgId,
    nextState.itens,
    (proposal as { moeda: string }).moeda,
  );
  if (!resolvido.ok) {
    return fail("validation_failed", t(resolvido.motivo), 422, { requestId });
  }

  const { data: updated, error } = await supabase
    .from("crm_proposals")
    .update({
      titulo: nextState.titulo,
      condicoes: nextState.condicoes,
      valid_until: nextState.valid_until,
      briefing_json: nextState.briefing,
      total_cents: resolvido.totalCents,
      pricing_status: resolvido.pricingStatus,
      revision: parsed.data.revision + 1,
    })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .eq("revision", parsed.data.revision)
    .select("id, revision")
    .maybeSingle();
  if (error || !updated) {
    return fail("proposal_context_stale", t("The proposal changed. Generate the suggestions again."), 409, { requestId });
  }

  await supabase.from("crm_proposal_items").delete().eq("organization_id", authz.org.orgId).eq("proposal_id", id);
  if (resolvido.itens.length > 0) {
    await supabase.from("crm_proposal_items").insert(
      resolvido.itens.map((it) => ({
        organization_id: authz.org.orgId,
        proposal_id: id,
        product_id: it.product_id,
        descricao: it.descricao,
        quantidade: it.quantidade,
        preco_unitario_cents: it.preco_unitario_cents,
        desconto_cents: it.desconto_cents,
        position: it.position,
      })),
    );
  }

  // D10: an orphaned proposal (deleted deal, null `lead_id`) remains editable
  // by the assistant; there is simply no deal on which to record activity.
  if (proposal.lead_id) {
    await emitLeadActivity(supabase, {
      organizationId: authz.org.orgId,
      leadId: proposal.lead_id,
      contactId: proposal.contact_id,
      type: "proposal_drafted",
      sourceModule: "proposals",
      sourceId: id,
      actor: { type: "user", id: authz.user.id },
      reason: `Proposal adjusted by the assistant (${parsed.data.mudancas.length} change(s))`,
    });
  }

  void audit({
    action: "proposal.assistant_applied",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
    metadata: { quantidade_de_mudancas: parsed.data.mudancas.length },
  });

  return ok({ id, revision: updated.revision, total_cents: resolvido.totalCents }, { requestId });
}
