import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/automation-rules/[id] — updates fields (including is_active — the UI switch).
 * DELETE /api/v1/automation-rules/[id] — deletes the rule.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail, noContent } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  MENSAGEM_CAMPO_DE_DATA_DO_CONTATO,
  campoDoGatilhoDeDataEhDoContato,
} from "@/lib/automation/campo-do-gatilho-de-data";
import {
  CAMPO_DO_MOTIVO_DA_PERDA,
  acoesDePerdaSemMotivo,
  lerEtapasDasAcoes,
  mensagemDaEtapaDePerdaSemMotivo,
} from "@/lib/automation/motivo-da-perda-na-acao";
import { autoriaDaMudanca } from "@/lib/operacao/autoria";
import type { Conditions } from "@/lib/automation/conditions";
import { updateAutomationRuleSchema } from "@/lib/schemas";
import {
  acoesQueFechamLaco,
  condicoesQueSoExistemNoNegocioAlterado,
  MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO,
  MENSAGEM_DO_LACO_DE_LEAD,
} from "@/lib/schemas/webhooks";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptRuleActionSecrets } from "@/lib/webhooks/secrets";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = updateAutomationRuleSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("invalid_request", t("Invalid data."), 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const supabase = await createClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("automation_rules")
    .select("id, trigger_event, trigger_config, actions, conditions")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!existing) return fail("not_found", t("Rule not found."), 404, { requestId });

  const webhookSourceId = parsed.data.trigger_config?.webhook_source_id;
  if (typeof webhookSourceId === "string") {
    const { data: source, error: sourceError } = await supabase
      .from("webhook_sources")
      .select("id")
      .eq("id", webhookSourceId)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (sourceError) return fail("internal_error", sourceError.message, 500, { requestId });
    if (!source) {
      return fail("invalid_request", t("The selected source does not belong to this company."), 422, { requestId });
    }
  }

  // A partial PATCH (only the trigger or only the actions) can create the #1528 loop through
  // the side door: the schema only sees it when both are sent together.
  const existingRule = existing as { trigger_event: string; actions: { type: string }[] | null };
  if (
    (parsed.data.trigger_event !== undefined || parsed.data.actions !== undefined) &&
    acoesQueFechamLaco(
      parsed.data.trigger_event ?? existingRule.trigger_event,
      parsed.data.actions ?? existingRule.actions ?? [],
    ).length
  ) {
    return fail("invalid_request", t(MENSAGEM_DO_LACO_DE_LEAD), 400, { requestId });
  }

  // Same check as POST, and only when the PATCH INCLUDES actions: a legacy rule pointing
  // to a loss stage without a reason continues to be saved when what …
  if (parsed.data.actions !== undefined) {
    const stagesByRuleAction = await lerEtapasDasAcoes(supabase, activeOrg.orgId, parsed.data.actions);
    if ("erro" in stagesByRuleAction) return fail("internal_error", stagesByRuleAction.erro, 500, { requestId });
    const missingLossReason = acoesDePerdaSemMotivo(parsed.data.actions, stagesByRuleAction.etapas);
    if (missingLossReason.length > 0) {
      return fail(
        "invalid_request",
        t(mensagemDaEtapaDePerdaSemMotivo(missingLossReason.map((finding) => finding.etapa), authz.user.idioma)),
        422,
        { requestId, details: { campo: CAMPO_DO_MOTIVO_DA_PERDA } },
      );
    }
  }

  // The `campo_alterado` condition (#1749) reads `event.fields`, which only the
  // "deal changed" trigger carries. The creation schema requires the full pair;
  const savedConditions = (existing as { conditions?: Conditions | null }).conditions ?? undefined;
  if (
    (parsed.data.trigger_event !== undefined || parsed.data.conditions !== undefined) &&
    condicoesQueSoExistemNoNegocioAlterado(
      parsed.data.trigger_event ?? existingRule.trigger_event,
      parsed.data.conditions ?? savedConditions,
    ).length
  ) {
    return fail("invalid_request", t(MENSAGEM_DO_CAMPO_ALTERADO_FORA_DO_GATILHO), 400, { requestId });
  }

  // A date trigger on a contact field (#2791) never fires: a rule arriving this way —
  // through the API, or a legacy rule being rewritten or re-enabled — is rejected. …
  if (
    parsed.data.trigger_event !== undefined ||
    parsed.data.trigger_config !== undefined ||
    parsed.data.is_active === true
  ) {
    const dateField = await campoDoGatilhoDeDataEhDoContato(
      supabase,
      activeOrg.orgId,
      parsed.data.trigger_event ?? existingRule.trigger_event,
      parsed.data.trigger_config ?? (existing as { trigger_config: unknown }).trigger_config,
    );
    if ("erro" in dateField) return fail("internal_error", dateField.erro, 500, { requestId });
    if (dateField.doContato) {
      return fail("invalid_request", t(MENSAGEM_CAMPO_DE_DATA_DO_CONTATO), 422, { requestId });
    }
  }

  // call_webhook secrets are never stored in plaintext in jsonb (migration 0041);
  const patch: Record<string, unknown> = {
    ...parsed.data,
    updated_at: new Date().toISOString(),
    ...autoriaDaMudanca({ type: "user", id: user.id, role: activeOrg.role }),
  };
  if (parsed.data.actions !== undefined) {
    const safeActions = await encryptRuleActionSecrets(createAdminClient(), parsed.data.actions);
    if (safeActions === null) {
      return fail(
        "encryption_unavailable",
        t("Couldn't securely save the webhook secret: this installation's encryption key isn't active. Whoever administers the server can fix it by running update.sh, which generates and activates the key."),
        422,
        { requestId },
      );
    }
    patch.actions = safeActions;
  }

  const { data: updated, error: updErr } = await supabase
    .from("automation_rules")
    .update(patch)
    .eq("id", id)
    .select("*")
    .single();
  if (updErr) return fail("internal_error", updErr.message, 500, { requestId });

  const { actions: _actionsWithSecrets, ...auditableRule } = parsed.data;
  void audit({
    action: "automation.rule_updated",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "automation_rule",
    resourceId: id,
    requestId,
    // actions are excluded from the audit: call_webhook config contains a plaintext secret in the input.
    metadata: { ...auditableRule, ...(parsed.data.actions !== undefined ? { actions_changed: true } : {}) },
  });

  return ok(updated, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("automation_rules")
    .select("id")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!existing) return fail("not_found", t("Rule not found."), 404, { requestId });

  const { error: deleteError } = await supabase.from("automation_rules").delete().eq("id", id);
  if (deleteError) return fail("internal_error", deleteError.message, 500, { requestId });

  void audit({
    action: "automation.rule_deleted",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "automation_rule",
    resourceId: id,
    requestId,
  });

  return noContent(requestId);
}
