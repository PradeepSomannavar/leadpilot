import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { drainEventLog } from "@/lib/event-log/drain";
import { withRequestOrigin } from "@/lib/event-log/origem-do-dreno";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { contactAndTwinIds } from "@/lib/channels/contato-por-telefone";
import { applyTextToFollowups } from "@/lib/followup/aplicar-inbound";
import {
  advanceActiveEnrollment,
  createSupabaseAdminClient,
  type TickDeps,
} from "@/lib/followup/engine";
import { sendPendingFixedText } from "@/lib/followup/enviar-texto-fixo";
import { FOLLOWUP_LEAD_TRIGGER_HANDLER_KEY } from "@/lib/followup/gatilho-lead.handler";
import { FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY } from "@/lib/followup/gatilho-retorno.handler";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { applyReactivityEvent, createSupabaseReactivityClient } from "@/lib/followup/reactivity";
import { logger } from "@/lib/logger";

export { sendPendingFixedText } from "@/lib/followup/enviar-texto-fixo";

export type InboundSignal = {
  organizationId: string;
  contactId: string;
  messageId?: string | null;
  texto?: string | null;
};

export type PipelineContact = {
  organizationId: string;
  contactId: string;
};

function tickDepsOf(admin: SupabaseClient): TickDeps {
  return {
    db: createSupabaseAdminClient(admin),
    clock: () => new Date(),
    enqueueJob: async (job) => {
      const { error } = await admin.from("job_queue").insert({
        organization_id: job.organization_id,
        contact_id: job.contact_id,
        kind: "followup_turn",
        payload: job.payload,
      });
      if (error) throw new Error(error.message);
    },
  };
}

async function tickActiveItemsOfContact(
  admin: SupabaseClient,
  contact: PipelineContact,
  statuses: ReadonlyArray<"active" | "waiting_reply"> = ["active"],
  opts?: { mesmoAntesDoPrazo?: boolean },
): Promise<number> {
  const ids = await contactAndTwinIds(admin, contact.organizationId, contact.contactId);
  let q = admin
    .from("followup_enrollments")
    .select("*")
    .eq("organization_id", contact.organizationId)
    .in("contact_id", ids)
    .in("status", [...statuses]);
  if (!opts?.mesmoAntesDoPrazo) {
    q = q.lte("next_eval_at", new Date().toISOString());
  }
  const { data, error } = await q.limit(8);
  if (error) throw new Error(error.message);
  const now = new Date().toISOString();
  const rows = (
    opts?.mesmoAntesDoPrazo
      ? (data ?? []).filter(
          (r) => r.status === "waiting_reply" || (typeof r.next_eval_at === "string" && r.next_eval_at <= now),
        )
      : (data ?? [])
  ) as EnrollmentRow[];
  const deps = tickDepsOf(admin);
  for (const row of rows) {
    await advanceActiveEnrollment(deps, row);
  }
  return rows.length;
}

async function acordarFollowupPorInbound(admin: SupabaseClient, signal: InboundSignal): Promise<void> {
  const db = createSupabaseReactivityClient(admin);
  await applyReactivityEvent(db, () => new Date(), {
    id: signal.messageId ?? `inbound:${signal.contactId}`,
    organization_id: signal.organizationId,
    event_type: "message.received",
    entity_kind: "message",
    entity_id: signal.messageId ?? null,
    payload: { contact_id: signal.contactId },
    metadata: { source: "kick-local-pipeline" },
    consumed_by: [],
    attempts: 0,
  });
}

async function accelerateThisContact(
  admin: SupabaseClient,
  contactLocal: PipelineContact,
  opts?: { incluirEsperaDeResposta?: boolean },
): Promise<void> {
  const ids = await contactAndTwinIds(admin, contactLocal.organizationId, contactLocal.contactId);
  const statuses: ReadonlyArray<"active" | "waiting_reply"> = opts?.incluirEsperaDeResposta
    ? ["active", "waiting_reply"]
    : ["active"];
  for (let i = 0; i < 6; i++) {
    const claimed = await tickActiveItemsOfContact(admin, contactLocal, statuses, {
      mesmoAntesDoPrazo: Boolean(opts?.incluirEsperaDeResposta),
    });
    const sentItems = await sendPendingFixedText(admin, ids);
    if (!claimed && !sentItems) break;
  }
}

function workerDrainsEventLog(): boolean {
  return /^(1|true|on|yes|sim)$/i.test(env.EVENT_LOG_WORKER_DRAINS.trim());
}

const HANDLERS_OF_DRAIN_OF_REQUEST = [
  FOLLOWUP_RETURN_TRIGGER_HANDLER_KEY,
  FOLLOWUP_LEAD_TRIGGER_HANDLER_KEY,
] as const;

export async function acelerarFollowupDoInbound(
  admin: SupabaseClient,
  inbound: InboundSignal,
): Promise<void> {
  try {
    try {
      await acordarFollowupPorInbound(admin, inbound);
    } catch (err) {
      logger.warn("[dev.pipeline] acordar follow-up falhou", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    try {
      await applyTextToFollowups(admin, inbound);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger.warn("[dev.pipeline] aplicar texto do inbound falhou", { error: detail });
    }
    await accelerateThisContact(admin, {
      organizationId: inbound.organizationId,
      contactId: inbound.contactId,
    });
  } catch (err) {
    logger.warn("[dev.pipeline] acelerar follow-up falhou (lead/mensagem já gravados)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function drainInboundEvents(
  admin: SupabaseClient,
  inbound?: InboundSignal,
): Promise<void> {
  try {
    ensureHandlersRegistered();
    try {
      const drain =
        inbound && workerDrainsEventLog()
          ? await withRequestOrigin(() =>
              drainEventLog(admin, {
                limit: 10,
                escopo: {
                  organizationId: inbound.organizationId,
                  handlers: HANDLERS_OF_DRAIN_OF_REQUEST,
                },
              }),
            )
          : await withRequestOrigin(() => drainEventLog(admin));
      logger.info("[dev.pipeline] event-log-drain", { ...drain });
    } catch (err) {
      logger.warn("[dev.pipeline] drain falhou; tick do follow-up segue", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (inbound) {
      await accelerateThisContact(admin, {
        organizationId: inbound.organizationId,
        contactId: inbound.contactId,
      });
    }
  } catch (err) {
    logger.warn("[dev.pipeline] acelerar falhou (lead/mensagem já gravados)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function accelerateEventPipeline(
  admin: SupabaseClient,
  inbound?: InboundSignal,
): Promise<void> {
  if (inbound) await acelerarFollowupDoInbound(admin, inbound);
  await drainInboundEvents(admin, inbound);
}

export async function kickLocalPipeline(
  admin: SupabaseClient,
  contactLocal2?: PipelineContact,
): Promise<void> {
  try {
    await accelerateEventPipeline(admin);
    if (contactLocal2) await accelerateThisContact(admin, contactLocal2);
  } catch (err) {
    logger.warn("[dev.pipeline] kick falhou (lead/mensagem já gravados)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
