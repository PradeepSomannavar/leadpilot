import type { SupabaseClient } from "@supabase/supabase-js";

import { env } from "@/lib/env";
import { drainEventLog } from "@/lib/event-log/drain";
import { comOrigemDeRequest } from "@/lib/event-log/origem-do-dreno";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import { idsDoContatoEGemeos } from "@/lib/channels/contato-por-telefone";
import { aplicarTextoNosFollowups } from "@/lib/followup/aplicar-inbound";
import {
  avancarEnrollmentAtivo,
  createSupabaseAdminClient,
  type TickDeps,
} from "@/lib/followup/engine";
import { enviarTextoFixoPendente } from "@/lib/followup/enviar-texto-fixo";
import { FOLLOWUP_GATILHO_LEAD_HANDLER_KEY } from "@/lib/followup/gatilho-lead.handler";
import { FOLLOWUP_GATILHO_RETORNO_HANDLER_KEY } from "@/lib/followup/gatilho-retorno.handler";
import type { EnrollmentRow } from "@/lib/followup/node-handlers";
import { applyReactivityEvent, createSupabaseReactivityClient } from "@/lib/followup/reactivity";
import { logger } from "@/lib/logger";

export { enviarTextoFixoPendente } from "@/lib/followup/enviar-texto-fixo";

export type SinalDeInbound = {
  organizationId: string;
  contactId: string;
  messageId?: string | null;
  texto?: string | null;
};

export type ContatoDoPipeline = {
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
  contact: ContatoDoPipeline,
  statuses: ReadonlyArray<"active" | "waiting_reply"> = ["active"],
  opts?: { mesmoAntesDoPrazo?: boolean },
): Promise<number> {
  const ids = await idsDoContatoEGemeos(admin, contact.organizationId, contact.contactId);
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
    await avancarEnrollmentAtivo(deps, row);
  }
  return rows.length;
}

async function acordarFollowupPorInbound(admin: SupabaseClient, signal: SinalDeInbound): Promise<void> {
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
  contactLocal: ContatoDoPipeline,
  opts?: { incluirEsperaDeResposta?: boolean },
): Promise<void> {
  const ids = await idsDoContatoEGemeos(admin, contactLocal.organizationId, contactLocal.contactId);
  const statuses: ReadonlyArray<"active" | "waiting_reply"> = opts?.incluirEsperaDeResposta
    ? ["active", "waiting_reply"]
    : ["active"];
  for (let i = 0; i < 6; i++) {
    const claimed = await tickActiveItemsOfContact(admin, contactLocal, statuses, {
      mesmoAntesDoPrazo: Boolean(opts?.incluirEsperaDeResposta),
    });
    const sentItems = await enviarTextoFixoPendente(admin, ids);
    if (!claimed && !sentItems) break;
  }
}

function workerDrainsEventLog(): boolean {
  return /^(1|true|on|yes|sim)$/i.test(env.EVENT_LOG_WORKER_DRAINS.trim());
}

const HANDLERS_OF_DRAIN_OF_REQUEST = [
  FOLLOWUP_GATILHO_RETORNO_HANDLER_KEY,
  FOLLOWUP_GATILHO_LEAD_HANDLER_KEY,
] as const;

export async function acelerarFollowupDoInbound(
  admin: SupabaseClient,
  inbound: SinalDeInbound,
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
      await aplicarTextoNosFollowups(admin, inbound);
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

export async function drenarEventosDoInbound(
  admin: SupabaseClient,
  inbound?: SinalDeInbound,
): Promise<void> {
  try {
    ensureHandlersRegistered();
    try {
      const drain =
        inbound && workerDrainsEventLog()
          ? await comOrigemDeRequest(() =>
              drainEventLog(admin, {
                limit: 10,
                escopo: {
                  organizationId: inbound.organizationId,
                  handlers: HANDLERS_OF_DRAIN_OF_REQUEST,
                },
              }),
            )
          : await comOrigemDeRequest(() => drainEventLog(admin));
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

export async function acelerarPipelineDeEventos(
  admin: SupabaseClient,
  inbound?: SinalDeInbound,
): Promise<void> {
  if (inbound) await acelerarFollowupDoInbound(admin, inbound);
  await drenarEventosDoInbound(admin, inbound);
}

export async function kickLocalPipeline(
  admin: SupabaseClient,
  contactLocal2?: ContatoDoPipeline,
): Promise<void> {
  try {
    await acelerarPipelineDeEventos(admin);
    if (contactLocal2) await accelerateThisContact(admin, contactLocal2);
  } catch (err) {
    logger.warn("[dev.pipeline] kick falhou (lead/mensagem já gravados)", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
