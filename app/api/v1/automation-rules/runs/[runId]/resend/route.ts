import { resultadosParaRecibo } from "@/lib/automation/resultado-para-recibo";
import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/automation-rules/runs/[runId]/resend — reruns ONLY the run rule's
 * `call_webhook` actions against the original event (`event_log` from …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { buildContext } from "@/lib/automation/engine";
import {
  executeCallWebhook,
  idDaEntrega,
  tentativasRegistradas,
} from "@/lib/automation/actions/call-webhook";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ runId: string }>;
}

interface RuleAction {
  type: string;
  config?: Record<string, unknown>;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { runId } = await ctx.params;
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const supabase = await createClient();

  const { data: run, error: runErr } = await supabase
    .from("automation_rule_runs")
    .select("id, rule_id, event_id")
    .eq("id", runId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (runErr) return fail("internal_error", runErr.message, 500, { requestId });
  if (!run) return fail("not_found", t("Run not found."), 404, { requestId });

  if (!run.event_id) {
    return fail("event_gone", t("The original event for this run was removed."), 409, { requestId });
  }

  const { data: rule, error: ruleErr } = await supabase
    .from("automation_rules")
    .select("id, name, actions")
    .eq("id", run.rule_id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (ruleErr) return fail("internal_error", ruleErr.message, 500, { requestId });
  if (!rule) return fail("not_found", t("Run rule not found."), 404, { requestId });

  const { data: eventRow, error: eventErr } = await supabase
    .from("event_log")
    .select("*")
    .eq("id", run.event_id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (eventErr) return fail("internal_error", eventErr.message, 500, { requestId });
  if (!eventRow) {
    return fail("event_gone", t("The original event for this run was removed."), 409, { requestId });
  }

  const typedEvent = eventRow as unknown as EventRow;
  const context = await buildContext(supabase, typedEvent);

  // The index is captured BEFORE filtering: it is the position in the full list that forms
  // the delivery ID; using the filtered list would give the same action a different ID.
  const ruleActions = (rule.actions ?? []) as RuleAction[];
  const callWebhookActions = ruleActions
    .map((action, index) => ({ action, indice: index }))
    .filter(({ action }) => action.type === "call_webhook");

  // `failed === 0` is TRUE for an empty list, and without this guard a rule
  // that lost its webhook actions (the operator removed the action in the editor, and the …
  if (callWebhookActions.length === 0) {
    return fail(
      "no_actions_to_resend",
      t("This automation no longer has any webhook action — there's nothing to resend."),
      409,
      { requestId },
    );
  }

  // All runs for the (rule, event) pair, not just the clicked one: two consecutive resends
  // from the same original run must not repeat the Attempt. …
  const { data: relatedRuns, error: runsErr } = await supabase
    .from("automation_rule_runs")
    .select("actions_result")
    .eq("organization_id", activeOrg.orgId)
    .eq("rule_id", rule.id)
    .eq("event_id", typedEvent.id);
  if (runsErr) return fail("internal_error", runsErr.message, 500, { requestId });

  // Actual admin in ctx: the executor decrypts config.secret_enc through RPC
  // fn_decrypt_oauth (granted only to service_role) — a session client would fail and …
  const adminForActions = createAdminClient();
  const results: ActionResultDetail[] = [];
  for (const { action, indice: index } of callWebhookActions) {
    const actionCtx: ActionCtx = {
      admin: adminForActions,
      organizationId: activeOrg.orgId,
      ruleId: rule.id,
      ruleName: (rule.name as string) ?? "Automation",
      event: typedEvent,
      context,
      requestId,
      actionIndex: index,
      ruleActions: ruleActions,
    };
    const deliveryId = idDaEntrega(typedEvent.id, rule.id, index, ruleActions);
    const result = await executeCallWebhook(actionCtx, action.config ?? {}, {
      primeiraTentativa: tentativasRegistradas(relatedRuns ?? [], deliveryId) + 1,
    });
    results.push({ ...result, detail: { ...result.detail, resent_from_run_id: runId } });
  }

  const failed = results.filter((r) => r.status === "failed").length;
  const status = failed === 0 ? "success" : failed === results.length ? "failed" : "partial";

  // RLS: automation_rule_runs is select-only for authenticated (writes belong to
  // service_role, as in the engine). Organization comes from authz — never from the body.
  const admin = createAdminClient();
  const { data: newRun, error: insErr } = await admin
    .from("automation_rule_runs")
    .insert({
      organization_id: activeOrg.orgId,
      rule_id: rule.id,
      event_id: typedEvent.id,
      status,
      actions_result: resultadosParaRecibo(results),
    })
    .select("*")
    .single();
  if (insErr || !newRun) {
    return fail("internal_error", insErr?.message ?? "run_insert_failed", 500, { requestId });
  }

  void audit({
    action: "automation.run_resent",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "automation_rule_run",
    resourceId: newRun.id,
    requestId,
    metadata: { original_run_id: runId, rule_id: rule.id },
  });

  return ok(newRun, { requestId, status: 201 });
}
