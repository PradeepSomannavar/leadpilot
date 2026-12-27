import { beginServiceAtOrigin, assertServiceBoundarySupabase } from "@/lib/customer-service/source";
/** MCP special tool — crm_request_human_handoff v2 (Spec 11 §3.3 + G6-01). */
import { z } from "zod";

import {
  triggerHandoff,
  type HandoffReason,
  type TriggerHandoffResult,
} from "@/lib/ai/handoff/orchestrator";
import { reasonCodeFromText } from "@/lib/escalation/handoff";
import { loadEligibleAttendants, InvalidRoutingSector } from "@/lib/routing/eligibles";
import { selectRoundRobin } from "@/lib/routing/decides";
import { getQueuePosition } from "@/lib/routing/queue";
import { logger } from "@/lib/logger";
import { isModuleEnabled } from "@/lib/installation/modules";
import type { McpToolDefinition } from "../types";

const inputShape = {
  conversation_id: z.string().uuid(),
  reason: z.string().min(1).max(500).optional().describe(
    "reason code or free text. Send exactly \"requested_human\" when the customer asks for a person; without it the handoff is recorded as low_confidence (the assistant didn't solve it on its own).",
  ),
  urgency: z.enum(["low", "normal", "high"]).default("normal"),
  o_que_tentei: z
    .array(
      z.object({
        o_que: z.string().min(1).max(200).describe("what you tried"),
        desfecho: z.string().min(1).max(200).optional().describe("how it turned out"),
      }),
    )
    .max(6)
    .optional()
    .describe("what you already tried, in order — keeps the person from redoing the same path"),
  cliente_quer: z
    .string()
    .min(1)
    .max(300)
    .optional()
    .describe("what the person is asking for, in their own words"),
  target_user_id: z.string().uuid().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
};

export const crmRequestHumanHandoff: McpToolDefinition<typeof inputShape> = {
  name: "crm_request_human_handoff",
  description:
    "Triggers a bot→human handoff. Marks the conversation as pending, silences the bot and chooses the destination by G5 routing: serves the target_user_id if eligible now, otherwise round-robin among those available; with nobody eligible it goes to the queue. Records activity + event_log + audit. Returns assigned_to OR queued+position. Use it when the customer asks for a human agent or the agent identifies the limit of automation.",
  inputSchema: inputShape,
  category: "handoff",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    // Conversation must belong to org (defense in depth — service role bypassa RLS).
    const { data: conv, error: convErr } = await ctx.supabase
      .from("conversations")
      .select("id, organization_id, contact_id, channel_session_id, awaiting_since, sector_id")
      .eq("organization_id", ctx.organizationId)
      .eq("id", input.conversation_id)
      .maybeSingle();
    if (convErr) throw new Error(convErr.message);
    if (!conv || conv.organization_id !== ctx.organizationId) {
      throw new Error("conversation_not_found");
    }

    const boundary = conv.contact_id ? await beginServiceAtOrigin(ctx.supabase, ctx.organizationId, conv.contact_id, conv.channel_session_id) : undefined;
    if (boundary && boundary.conversation_id !== input.conversation_id) throw new Error("service_scope_mismatch");

    // Try to find a lead linked to this contact (best effort for activity insert).
    let leadId: string | null = null;
    if (conv.contact_id) {
      const { data: leadRow } = await ctx.supabase
        .from("crm_leads")
        .select("id")
        .eq("organization_id", ctx.organizationId)
        .eq("contact_id", conv.contact_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      leadId = leadRow?.id ?? null;
    }

    const result = await triggerHandoff({
      serviceBoundary: boundary,
      conversationId: input.conversation_id,
      organizationId: ctx.organizationId,
      reason: motivoDoAgenteExterno(input.reason),
      origem: "mcp_externo",
      motivoTexto: input.reason ?? null,
      declarado: {
        ...(input.o_que_tentei !== undefined ? { tentativas: input.o_que_tentei } : {}),
        cliente_quer: input.cliente_quer ?? null,
      },
      leadId,
      metadata: {
        source: "ai_agent",
        urgency: input.urgency,
        ...(ctx.actor.type === "ai_agent" ? { run_id: ctx.actor.id } : {}),
        ...(input.metadata ?? {}),
      },
    });

    let assignedUserId: string | null = null;
    let queued = false;
    let position: number | null = null;

    if (result.triggered) {
      const now = new Date();
      const sectorId = conv.sector_id && (await isModuleEnabled(ctx.supabase, "setores")) ? conv.sector_id : null;
      let eligibles: Awaited<ReturnType<typeof loadEligibleAttendants>>;
      try {
        eligibles = await loadEligibleAttendants(ctx.supabase, ctx.organizationId, now, sectorId
          ? { kind: "sector", sectorId, channelSessionId: conv.channel_session_id }
          : { kind: "conversation_channel", channelSessionId: conv.channel_session_id });
      } catch (error) {
        if (!(error instanceof InvalidRoutingSector)) throw error;
        eligibles = await loadEligibleAttendants(ctx.supabase, ctx.organizationId, now, {
          kind: "conversation_channel", channelSessionId: conv.channel_session_id,
        });
      }
      const picked =
        input.target_user_id && eligibles.some((e) => e.userId === input.target_user_id)
          ? input.target_user_id
          : selectRoundRobin(eligibles);

      if (picked) {
        // G3-02: reassignment auditado — UPDATE (kind ai→'user') + evento
        if (boundary) await assertServiceBoundarySupabase(ctx.supabase, boundary);
        const { data: claimed, error: assignErr } = await ctx.supabase.rpc("fn_channel_routing_claim", {
          p_org: ctx.organizationId, p_conversation: input.conversation_id,
          p_channel: conv.channel_session_id, p_user: picked, p_reason: "handoff",
          p_schedule: eligibles.find((candidate) => candidate.userId === picked)?.scheduleSnapshot ?? {},
        });
        if (assignErr || claimed !== "assigned") {
          logger.warn("[mcp.handoff] assignment failed", {
            conversation_id: input.conversation_id,
            error: assignErr?.message ?? "0 rows (conversation not found)",
          });
        } else {
          assignedUserId = picked;
        }
      }

      if (!assignedUserId) {
        const { data: queuedRows, error: kindErr } = await ctx.supabase
          .from("conversations").update({ assignee_kind: null })
          .eq("id", input.conversation_id).eq("organization_id", ctx.organizationId)
          .is("assigned_to_user_id", null).in("status", ["open", "pending", "ai_handling"])
          .select("id");
        if (kindErr) throw new Error(kindErr.message);
        if (!queuedRows?.length) {
          const { data: current, error } = await ctx.supabase.from("conversations")
            .select("assigned_to_user_id").eq("id", input.conversation_id)
            .eq("organization_id", ctx.organizationId).maybeSingle();
          if (error) throw new Error(error.message);
          assignedUserId = current?.assigned_to_user_id ?? null;
        } else {
          const { error } = await ctx.supabase.rpc("fn_request_channel_routing", {
            p_org: ctx.organizationId, p_conversation: input.conversation_id,
          });
          if (error) throw new Error(error.message);
        }
        queued = Boolean(queuedRows?.length);
        position = queued ? await getQueuePosition(
          ctx.supabase,
          ctx.organizationId,
          conv.awaiting_since ?? null,
          now,
        ) : null;
      }
    }

    return {
      handoff_recorded: result.triggered,
      conversation_id: input.conversation_id,
      assigned_to: assignedUserId,
      queued,
      position,
      assigned_to_user_id: assignedUserId,
      idempotent: !result.triggered && result.reason === "idempotent_5s",
      next_action: nextStep(result),
    };
  },
};

function nextStep(result: TriggerHandoffResult): string {
  if (!result.triggered) {
    return "The conversation didn't leave automated support — end the turn and don't promise the customer anything.";
  }
  if (result.aviso?.avisado === true) {
    return "The customer was already told that a person will take over — end the turn.";
  }
  return (
    "Couldn't notify the customer (the channel didn't deliver the message); the team was alerted to this. End the turn."
  );
}

function motivoDoAgenteExterno(text: string | null | undefined): HandoffReason {
  const code = reasonCodeFromText(text);
  return code === "suspected_optout" ||
    code === "caso_escalado" ||
    code === "verificacao_manual" ||
    code === "restricao_comercial"
    ? "low_confidence"
    : code;
}
