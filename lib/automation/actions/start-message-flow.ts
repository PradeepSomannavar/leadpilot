import { serviceForAutomation } from "@/lib/customer-service/automation-source";

import { registerAction } from "@/lib/automation/actions";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { startCustomerServiceFlow } from "@/lib/followup/customer-service";
import { enrollFollowupFlow } from "@/lib/followup/enroll";
import { isModuleEnabled } from "@/lib/installation/modules";

const TYPE = "start_message_flow";


const LIVE = ["active", "waiting_reply", "paused_handoff", "paused_manual"] as const;

const REPLACEABLE = ["active", "waiting_reply"] as const;
export const REPLACED_BY_RULE_REASON =
  "Replaced by another flow started by an automation";
export const EVENTO_SUBSTITUIDO_POR_REGRA = "replaced_by_rule";

type Replacement =
  | { ok: true; enrollmentId: string; pointerId: string }
  | { ok: false; reason: "same_flow" | "live_enrollment_paused" | "not_replaced" };


async function replaceLiveEnrollment(
  ctx: ActionCtx,
  contactId: string,
  pointerId: string,
): Promise<Replacement> {
  const { data: live, error } = await ctx.admin
    .from("followup_enrollments")
    .select("id, pointer_id, status, current_node_id")
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", contactId)
    .in("status", [...LIVE])
    .maybeSingle();
  if (error) throw new Error(error.message);
  const current = live as {
    id: string;
    pointer_id: string;
    status: string;
    current_node_id: string | null;
  } | null;
  if (!current) return { ok: false, reason: "not_replaced" };
  if (current.pointer_id === pointerId) return { ok: false, reason: "same_flow" };
  if (!(REPLACEABLE as readonly string[]).includes(current.status)) {
    return { ok: false, reason: "live_enrollment_paused" };
  }

  const now = new Date().toISOString();
  const { data: closed, error: updErr } = await ctx.admin
    .from("followup_enrollments")
    .update({
      status: "cancelled",
      cancel_reason: REPLACED_BY_RULE_REASON,
      outcome: null,
      next_eval_at: null,
      claimed_until: null,
      completed_at: now,
      updated_at: now,
    })
    .eq("organization_id", ctx.organizationId)
    .eq("id", current.id)
    .in("status", [...REPLACEABLE])
    .select("id");
  if (updErr) throw new Error(updErr.message);
  if ((closed ?? []).length === 0) return { ok: false, reason: "not_replaced" };


  const { error: evErr } = await ctx.admin.from("followup_enrollment_events").insert({
    organization_id: ctx.organizationId,
    enrollment_id: current.id,
    node_id: current.current_node_id,
    event_type: EVENTO_SUBSTITUIDO_POR_REGRA,
    payload: { rule_id: ctx.ruleId, rule_name: ctx.ruleName, new_pointer_id: pointerId },
  });
  if (evErr) throw new Error(evErr.message);
  return { ok: true, enrollmentId: current.id, pointerId: current.pointer_id };
}


type Surface = "followup" | "atendimento";

function contactIdFromCtx(ctx: ActionCtx): string | null {
  const contact = ctx.context.contact as { id?: string } | undefined;
  if (typeof contact?.id === "string" && contact.id) return contact.id;
  const lead = ctx.context.lead as { contact_id?: string | null } | undefined;
  if (typeof lead?.contact_id === "string" && lead.contact_id) return lead.contact_id;
  return null;
}

export async function executeStartMessageFlow(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const pointerId = typeof config.flow_pointer_id === "string" ? config.flow_pointer_id : null;
  if (!pointerId) {
    return { type: TYPE, status: "failed", error: "missing_config" };
  }

  const contactId = contactIdFromCtx(ctx);
  if (!contactId) {
    return { type: TYPE, status: "skipped", detail: { reason: "no_contact" } };
  }


  if ((ctx.context.contact as { is_blocked?: boolean } | undefined)?.is_blocked === true) {
    return { type: TYPE, status: "skipped", detail: { reason: "contact_blocked" } };
  }



  const surface: Surface = config.surface === "atendimento" ? "atendimento" : "followup";
  if (surface === "atendimento") {
    return armScriptOfCustomerService(ctx, pointerId, contactId);
  }

  const enroll = () =>
    enrollFollowupFlow(ctx.admin, {
      resolveServiceBoundary: () => serviceForAutomation(ctx, contactId),
      organizationId: ctx.organizationId,
      pointerId,
      contactId,
      actorUserId: null,
      requestId: `rule:${ctx.ruleId}`,
    });

  let result = await enroll();
  let replaced: { enrollmentId: string; pointerId: string } | null = null;

  if (!result.ok && result.code === "conflict" && config.replace_live_flow === true) {
    const change = await replaceLiveEnrollment(ctx, contactId, pointerId);


    if (!change.ok && change.reason === "same_flow") {
      return {
        type: TYPE,
        status: "failed",
        error: "live_enrollment_exists",
        detail: { reason: "same_flow" },
      };
    }
    if (!change.ok && change.reason === "live_enrollment_paused") {
      return {
        type: TYPE,
        status: "failed",
        error: "live_enrollment_exists",
        detail: { reason: "live_enrollment_paused" },
      };
    }
    if (change.ok) replaced = { enrollmentId: change.enrollmentId, pointerId: change.pointerId };


    result = await enroll();
  }

  if (!result.ok) {
    if (result.code === "conflict") {
      return {
        type: TYPE,
        status: "failed",
        error: "live_enrollment_exists",
        detail: { reason: "live_enrollment_exists" },
      };
    }
    if (result.code === "flow_not_active") {
      return { type: TYPE, status: "skipped", detail: { reason: "flow_not_active" } };
    }
    return { type: TYPE, status: "failed", error: result.message, detail: { code: result.code } };
  }

  return {
    type: TYPE,
    status: "success",
    detail: {
      enrollment_id: result.enrollment.id,
      ...(replaced
        ? {
            replaced_enrollment_id: replaced.enrollmentId,
            replaced_pointer_id: replaced.pointerId,
          }
        : {}),
    },
  };
}


async function armScriptOfCustomerService(
  ctx: ActionCtx,
  pointerId: string,
  contactId: string,
): Promise<ActionResultDetail> {


  if (!(await isModuleEnabled(ctx.admin, "fluxos_atendimento"))) {
    return { type: TYPE, status: "skipped", detail: { reason: "modulo_desligado" } };
  }

  let pool;
  try {
    pool = getRequestPool();
  } catch {
    return {
      type: TYPE,
      status: "failed",
      error: "banco_do_roteiro_indisponivel",
      detail: { reason: "banco_do_roteiro_indisponivel" },
    };
  }



  const boundary = await serviceForAutomation(ctx, contactId);

  const enrollmentId = await startCustomerServiceFlow(pool, {
    organizationId: ctx.organizationId,
    contactId,
    flowPointerId: pointerId,
    conversationId: boundary.conversation_id,
    origem: "automacao",
  });


  if (enrollmentId === null) {
    return { type: TYPE, status: "skipped", detail: { reason: "roteiro_nao_iniciado" } };
  }

  return {
    type: TYPE,
    status: "success",
    detail: { enrollment_id: enrollmentId },
  };
}

registerAction({ type: TYPE, execute: executeStartMessageFlow });
