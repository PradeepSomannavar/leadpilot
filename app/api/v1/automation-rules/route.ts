import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/automation-rules — lists the active organization's automation rules.
 * POST /api/v1/automation-rules — creates a rule.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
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
import { createAutomationRuleSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptRuleActionSecrets } from "@/lib/webhooks/secrets";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("automation_rules")
    .select("*")
    .eq("organization_id", activeOrg.orgId)
    .order("created_at", { ascending: false });
  if (error) return fail("internal_error", error.message, 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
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
  const parsed = createAutomationRuleSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("invalid_request", t("Invalid data."), 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  // call_webhook secrets are never stored in plaintext in jsonb (migration 0041).
  const safeActions = await encryptRuleActionSecrets(createAdminClient(), parsed.data.actions);
  if (safeActions === null) {
    return fail(
      "encryption_unavailable",
      t("Couldn't securely save the webhook secret: this installation's encryption key isn't active. Whoever administers the server can fix it by running update.sh, which generates and activates the key. In the meantime, you can create the action without a secret."),
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  // The action had no way to provide the reason, so a rule pointing to a loss
  // stage was SAVED and failed on every execution (#917 rejects moving …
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
  const dateField = await campoDoGatilhoDeDataEhDoContato(
    supabase,
    activeOrg.orgId,
    parsed.data.trigger_event,
    parsed.data.trigger_config,
  );
  if ("erro" in dateField) return fail("internal_error", dateField.erro, 500, { requestId });
  if (dateField.doContato) {
    return fail("invalid_request", t(MENSAGEM_CAMPO_DE_DATA_DO_CONTATO), 422, { requestId });
  }
  const { data: created, error: insErr } = await supabase
    .from("automation_rules")
    .insert({
      organization_id: activeOrg.orgId,
      created_by_user_id: user.id,
      name: parsed.data.name,
      trigger_event: parsed.data.trigger_event,
      conditions: parsed.data.conditions,
      actions: safeActions,
      // The pipeline date trigger (#989) needs the rule to store the pipeline,
      // field, and signed N — without these, the scan does not know where to look.
      trigger_config: parsed.data.trigger_config ?? {},
    })
    .select("*")
    .single();
  if (insErr || !created) {
    return fail("internal_error", insErr?.message ?? "automation_rule_insert_failed", 500, { requestId });
  }

  void audit({
    action: "automation.rule_created",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "automation_rule",
    resourceId: created.id,
    requestId,
    metadata: { name: parsed.data.name, trigger_event: parsed.data.trigger_event },
  });

  return ok(created, { requestId, status: 201 });
}
