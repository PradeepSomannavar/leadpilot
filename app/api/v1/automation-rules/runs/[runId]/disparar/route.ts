import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/automation-rules/runs/[runId]/disparar — dispatches what the
 * automation HELD because AI acted in assisted mode (doc 301 = B …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import "@/lib/automation/actions/register-all";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAction } from "@/lib/automation/actions";
import { buildContext, statusDoRun } from "@/lib/automation/engine";
import { MOTIVO_PARADA_NO_ASSISTIDO, REF_DO_AVISO_DE_PARADA } from "@/lib/automation/parada-no-assistido";
import { falhaDeExecucaoParaRecibo, resultadosParaRecibo } from "@/lib/automation/resultado-para-recibo";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const authz = await requireRole("manager", { requestId, resource: "automation_rules" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const { runId } = await ctx.params;
  if (!UUID_RX.test(runId)) return fail("invalid_request", t("Run not found."), 400, { requestId });

  const admin = createAdminClient();

  // THE LOCK: change the notice from open to resolved. Whoever changes it dispatches.
  const { data: travados, error: lockError } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved" })
    .eq("organization_id", activeOrg.orgId)
    .eq("kind", "other")
    .eq("ref_kind", REF_DO_AVISO_DE_PARADA)
    .eq("ref_id", runId)
    .in("status", ["open", "ack"])
    .select("id");
  if (lockError) return fail("internal_error", lockError.message, 500, { requestId });
  const noticeId = (travados ?? [])[0]?.id as string | undefined;
  if (!noticeId) {
    return fail(
      "state_conflict",
      t("There is nothing held to send in this notice: it was already sent or dismissed."),
      409,
      { requestId },
    );
  }
  const reopenNotice = async () => {
    await admin.from("agent_inbox_items").update({ status: "open" }).eq("id", noticeId).eq("organization_id", activeOrg.orgId);
  };

  try {
    const supabase = await createClient();
    const { data: run, error: runErr } = await supabase
      .from("automation_rule_runs")
      .select("id, rule_id, event_id, contact_id, actions_result")
      .eq("id", runId)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (runErr) throw new Error(runErr.message);
    if (!run) {
      await reopenNotice();
      return fail("not_found", t("Run not found."), 404, { requestId });
    }
    if (!run.event_id) {
      await reopenNotice();
      return fail("event_gone", t("The original event for this run was removed."), 409, { requestId });
    }

    const { data: rule, error: ruleErr } = await supabase
      .from("automation_rules")
      .select("id, name, actions")
      .eq("id", run.rule_id)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (ruleErr) throw new Error(ruleErr.message);
    if (!rule) {
      await reopenNotice();
      return fail("not_found", t("Run rule not found."), 404, { requestId });
    }

    // The receipt has one result per action, in `rule.actions` order.
    const ruleActions = (rule.actions ?? []) as RuleAction[];
    const receipt = (run.actions_result ?? []) as ActionResultDetail[];
    const heldActions = receipt
      .map((r, index) => ({ r, indice: index }))
      .filter(({ r }) => r.error === MOTIVO_PARADA_NO_ASSISTIDO);
    if (!heldActions.length || heldActions.some(({ r, indice: index }) => ruleActions[index]?.type !== r.type)) {
      await reopenNotice();
      return fail(
        "state_conflict",
        t("The automation changed after the action was held. Open the automation and check it before sending."),
        409,
        { requestId },
      );
    }

    const { data: eventRow, error: eventErr } = await supabase
      .from("event_log")
      .select("*")
      .eq("id", run.event_id)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (eventErr) throw new Error(eventErr.message);
    if (!eventRow) {
      await reopenNotice();
      return fail("event_gone", t("The original event for this run was removed."), 409, { requestId });
    }
    const event = eventRow as unknown as EventRow;
    const context = await buildContext(admin, event);
    const serviceBoundaries = new Map<string, Promise<ServiceBoundary>>();
    const base = (index: number): ActionCtx => ({
      admin,
      serviceBoundaries,
      organizationId: activeOrg.orgId,
      ruleId: rule.id as string,
      ruleName: (rule.name as string) ?? "Automation",
      event: event,
      context,
      requestId: event.id,
      actionIndex: index,
      ruleActions: ruleActions,
    });

    // The same pre-check as the engine, for ALL actions before executing any of them.
    let calendarSkip: { appointment_id: string | null } | undefined;
    for (const { indice: index } of heldActions) {
      const action = ruleActions[index]!;
      const until = await getAction(action.type)?.postponeUntil?.(
        { ...base(index), anotarPuloPelaAgenda: (appointmentId) => (calendarSkip = { appointment_id: appointmentId }) },
        action.config ?? {},
      );
      if (until) {
        await reopenNotice();
        return fail(
          "dispatch_postponed",
          t("It is now outside this number's sending window (or at the daily limit). Nothing was sent; try again after the time shown."),
          409,
          { requestId, details: { retry_at: until } },
        );
      }
    }

    const results: ActionResultDetail[] = [];
    for (const { indice: index } of heldActions) {
      const action = ruleActions[index]!;
      const executor = getAction(action.type);
      let result: ActionResultDetail;
      if (!executor) {
        result = { type: action.type, status: "failed", error: "unknown_action" };
      } else {
        try {
          result = await executor.execute({ ...base(index), puloCongeladoPelaAgenda: calendarSkip }, action.config ?? {});
        } catch (err) {
          result = falhaDeExecucaoParaRecibo(action.type, err);
        }
      }
      results.push({ ...result, detail: { ...result.detail, dispatched_from_run_id: runId } });
    }

    const { data: newRun, error: insErr } = await admin
      .from("automation_rule_runs")
      .insert({
        organization_id: activeOrg.orgId,
        rule_id: rule.id,
        event_id: event.id,
        contact_id: run.contact_id ?? null,
        status: statusDoRun(results),
        actions_result: resultadosParaRecibo(results),
      })
      .select("*")
      .single();
    if (insErr || !newRun) {
      // Anything that was going to be sent has already been sent: reopening the notice would invite a second dispatch.
      return fail("internal_error", insErr?.message ?? "run_insert_failed", 500, { requestId });
    }

    // "Nothing was sent" only when ALL actions finished without effect: `failed`/`skipped` and
    // no message was created.
    const nothingWasSent = results.every(
      (r) => (r.status === "failed" || r.status === "skipped") && r.detail?.message_id == null,
    );
    if (nothingWasSent) await reopenNotice();

    void audit({
      action: "automation.held_actions_dispatched",
      actorUserId: user.id,
      organizationId: activeOrg.orgId,
      resourceType: "automation_rule_run",
      resourceId: newRun.id,
      requestId,
      metadata: { held_run_id: runId, rule_id: rule.id, action_types: heldActions.map(({ r }) => r.type) },
    });

    if (nothingWasSent) {
      return fail(
        "dispatch_failed",
        t("Could not send. The notice stays open if nothing went out; read the reason in the automations activity."),
        422,
        { requestId, details: { run_id: newRun.id } },
      );
    }
    return ok(newRun, { requestId, status: 201 });
  } catch (err) {
    await reopenNotice();
    return fail("internal_error", err instanceof Error ? err.message : String(err), 500, { requestId });
  }
}
