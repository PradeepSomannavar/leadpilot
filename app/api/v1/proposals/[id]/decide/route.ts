import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { cancelCallbackInCrm } from "@/lib/followup/return-crm";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { ifProposalsDisabled } from "@/lib/proposals/entry-point";

export const dynamic = "force-dynamic";
const bodySchema = z.object({
  decisao: z.enum(["aceita", "recusada"]),
  motivo: z.string().max(1000).optional(),
});
type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await ifProposalsDisabled(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", t("Invalid fields."), 422, { requestId });

  const supabase = await createClient();
  const { data: proposal, error } = await supabase
    .from("crm_proposals")
    .update({
      status: parsed.data.decisao,
      decided_at: new Date().toISOString(),
      decided_by_user_id: authz.user.id,
      decision_reason: parsed.data.motivo ?? null,
    })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .eq("status", "enviada")
    .select("id, lead_id, contact_id, retorno_id")
    .maybeSingle();
  if (error) return fail("internal_error", t("Failed to record the decision."), 500, { requestId });
  if (!proposal) {
    return fail("proposal_context_stale", t("You can only decide on a sent proposal."), 409, { requestId });
  }

  // The lead's value_cents does NOT change here (spec §16.2 — lost deals
  // retain their value).
  if (proposal.lead_id) {
    await emitLeadActivity(supabase, {
      organizationId: authz.org.orgId,
      leadId: proposal.lead_id,
      contactId: proposal.contact_id,
      type: parsed.data.decisao === "aceita" ? "proposal_accepted" : "proposal_declined",
      sourceModule: "proposals",
      sourceId: id,
      actor: { type: "user", id: authz.user.id },
      reason:
        parsed.data.decisao === "aceita"
          ? "Proposal accepted by the customer"
          : `Proposal declined${parsed.data.motivo ? `: ${parsed.data.motivo}` : ""}`,
    });
  }

  // N2 — deciding resolves the proposal, so the automatic follow-up scheduled
  // when it was sent is no longer needed.
  if ((proposal as { retorno_id: string | null }).retorno_id) {
    try {
      await cancelCallbackInCrm(
        { admin: supabase, orgId: authz.org.orgId, actor: { type: "user", id: authz.user.id } },
        (proposal as { retorno_id: string }).retorno_id,
        { motivo: `Proposal ${parsed.data.decisao} — automatic follow-up is no longer needed` },
      );
    } catch (error) {
      logger.warn("proposal.decide: cancelamento do retorno automático falhou sem bloquear a decisão", {
        propostaId: id,
        organizationId: authz.org.orgId,
        erro: error instanceof Error ? error.message : String(error),
      });
    }
  }

  void audit({
    action: parsed.data.decisao === "aceita" ? "proposal.aceita" : "proposal.recusada",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "crm_proposals",
    resourceId: id,
    requestId,
  });

  return ok({ id, status: parsed.data.decisao }, { requestId });
}
