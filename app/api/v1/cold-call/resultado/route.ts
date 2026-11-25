import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/cold-call/resultado — what happened on the call. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  comMotivosDoColdCall,
  configDoFunil,
  motivoParaNaoLigar,
  RESULTADOS,
  resultadoSchema,
} from "@/lib/cold-call/regras";
import { seColdCallDesligado } from "@/lib/cold-call/modulo";
import { traduzir } from "@/lib/i18n/dicionario";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { encerraDemanda } from "@/lib/leads/encerramento";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * A pipeline created before Cold Call reasons existed rejected every closure with 422
 * `lost_reason_invalid` (#3941). Add them here once, before closing.
 */
async function ensureColdCallReasons(orgId: string, pipelineId: string, existingSettings: unknown): Promise<boolean> {
  if (!comMotivosDoColdCall(existingSettings)) return false;
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("crm_pipelines")
    .select("settings")
    .eq("id", pipelineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const settings = (data as { settings?: unknown } | null)?.settings;
  const newSettings = configDoFunil(settings) ? comMotivosDoColdCall(settings) : null;
  if (!newSettings) return false;
  // Ponytail: read and rewrite `settings`; a simultaneous save from Settings could be
  // overwritten. Use an atomic RPC merge if that becomes an issue.
  const { error: saveError } = await admin
    .from("crm_pipelines")
    .update({ settings: newSettings })
    .eq("id", pipelineId)
    .eq("organization_id", orgId);
  if (saveError) throw new Error(saveError.message);
  return true;
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await seColdCallDesligado(requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsedResult = resultadoSchema.safeParse(await req.json().catch(() => null));
  if (!parsedResult.success) return fail("unprocessable_entity", t("Choose the call outcome."), 422, { requestId });
  const { lead_id: leadId, resultado: outcome, nota: note } = parsedResult.data;
  const outcomeRule = RESULTADOS[outcome];

  const supabase = await createClient();
  const { data: lead, error } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id, stage_id, contact_id, crm_pipelines(settings)")
    .eq("id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Lead not found."), 404, { requestId });

  const pipeline = lead.crm_pipelines as unknown as { settings: unknown } | null;
  if (!configDoFunil(pipeline?.settings)) {
    return fail("unprocessable_entity", t("This lead isn't in the cold call pipeline."), 422, { requestId });
  }

  // A contact who asked not to be disturbed must not receive a call — same rule as the voice route
  // (app/api/v1/voice/calls/route.ts), with the same codes.
  if (outcome !== "removido" && lead.contact_id) {
    const { data: contact, error: contactError } = await supabase
      .from("contacts")
      .select("is_blocked, is_personal, is_anonymized")
      .eq("id", lead.contact_id)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (contactError) return fail("internal_error", contactError.message, 500, { requestId });
    const motivo = motivoParaNaoLigar(contact);
    if (motivo === "bloqueado") return fail("forbidden", t("Contact blocked support."), 403, { requestId });
    if (motivo === "pessoal") return fail("forbidden", t("Contact marked as personal."), 403, { requestId });
    if (motivo === "anonimizado") {
      return fail("contact_anonymized", t("An anonymized contact can't be called."), 422, { requestId });
    }
  }

  const ctx = { organization_id: orgId, actor: { type: "user" as const, id: authz.user.id }, requestId };
  const actor = ctx.actor;
  let reasonsAdded = false;

  try {
    if ("etapa" in outcomeRule) {
      const { data: stage, error: stageError } = await supabase
        .from("crm_stages")
        .select("id")
        .eq("organization_id", orgId)
        .eq("pipeline_id", lead.pipeline_id)
        .eq("slug", outcomeRule.etapa)
        .maybeSingle();
      if (stageError) return fail("internal_error", stageError.message, 500, { requestId });
      if (!stage) {
        return fail("unprocessable_entity", `${t("Missing stage in the pipeline:")} ${t(outcomeRule.rotulo)}`, 422, { requestId });
      }
      if (stage.id !== lead.stage_id) await moveLeadHandler(supabase, ctx, leadId, { to_stage_id: stage.id });
    } else {
      reasonsAdded = await ensureColdCallReasons(orgId, lead.pipeline_id, pipeline?.settings);
      await encerraDemanda(supabase, ctx, { leadId, desfecho: "lost", motivo: outcomeRule.rotulo });
    }
  } catch (err) {
    if (err instanceof ApiError) return fail(err.code, err.message, err.status, { requestId });
    return fail("internal_error", (err as Error).message, 500, { requestId });
  }

  const activityResult = await emitLeadActivity(supabase, {
    organizationId: orgId,
    leadId,
    contactId: lead.contact_id,
    type: "cold_call_result",
    sourceModule: "cold_call",
    actor,
    reason: note ? `${outcomeRule.rotulo}: ${note}` : outcomeRule.rotulo,
    payload: { resultado: outcome },
  });

  void audit({
    action: "cold_call.result",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "crm_leads",
    resourceId: leadId,
    requestId,
    metadata: { resultado: outcome, historico_gravado: activityResult.ok, motivos_acrescentados_ao_funil: reasonsAdded },
  });
  return ok({ resultado: outcome, historico_gravado: activityResult.ok }, { requestId });
}
