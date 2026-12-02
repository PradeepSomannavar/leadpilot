import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import { avisoDeEventoMorto, MENSAGEM_QUE_NAO_ENTROU } from "@/lib/event-log/aviso-de-evento-morto";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";
import { processarEventoWaha } from "@/lib/waha/desfecho-do-webhook";
import { conferirContratoWaha, type WahaRoteamento } from "@/lib/waha/envelope";
import { PREFIXO_TRANSITORIA } from "@/lib/waha/falha-transitoria";

import { marcarArquivoDoWebhookComoMorto } from "./arquivo-de-webhook";

export const ESPERA_MS = 2 * 60 * 1000;
export const MAX_TENTATIVAS = 20;
const BATCH = 50;
const FAILURES_CONSECUTIVE_TO_STOP = 3;

type Admin = ReturnType<typeof createAdminClient>;

interface RowArchived {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  payload_parsed: unknown;
  attempts: number;
  error_message: string | null;
}

export interface ResultadoDoReplay {
  lidas: number;
  processadas: number;
  ainda_falhando: number;
  desistidas: number;
}

async function giveUp(
  admin: Admin,
  row: RowArchived,
  r: ResultadoDoReplay,
  outcome: { motivo: string; tentativas: number; avisar: boolean },
): Promise<void> {
  const result = await marcarArquivoDoWebhookComoMorto(
    admin,
    row,
    { status: "error", attempts: row.attempts },
    outcome,
  );
  if (result === "falhou") r.ainda_falhando += 1;
  if (result !== "gravado") return;
  r.desistidas += 1;
  if (outcome.avisar) await notifyMessageLost(admin, row, outcome.tentativas);
}

async function notifyMessageLost(admin: Admin, rowLocal: RowArchived, attemptsLocal: number): Promise<void> {
  try {
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", rowLocal.organization_id)
      .eq("kind", "event_dead")
      .eq("status", "open")
      .eq("title", MENSAGEM_QUE_NAO_ENTROU.titulo)
      .limit(1)
      .maybeSingle();
    if (alreadyOpen) return;
    const { title, body } = avisoDeEventoMorto({
      eventType: "waha.webhook",
      tentativas: attemptsLocal,
      motivo: rowLocal.error_message ?? "transient database failure",
      efeito: MENSAGEM_QUE_NAO_ENTROU,
    });
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: rowLocal.organization_id,
      kind: "event_dead",
      severity: "critical",
      title,
      body,
    });
    if (error && error.code !== "23505") {
      logger.error("[webhook-replay] aviso na Central falhou", {
        organization_id: rowLocal.organization_id,
        detail: error.message,
      });
    }
  } catch (err) {
    logger.error("[webhook-replay] aviso na Central falhou", {
      organization_id: rowLocal.organization_id,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function reprocessarArquivoDeWebhooks(
  admin: Admin,
  now: Date,
  requestId: string,
): Promise<ResultadoDoReplay> {
  const cutoff = new Date(now.getTime() - ESPERA_MS).toISOString();
  const { data, error } = await admin
    .from("webhook_events_log")
    .select("id, organization_id, channel_session_id, payload_parsed, attempts, error_message")
    .eq("provider", "waha")
    .eq("status", "error")
    .like("error_message", `${PREFIXO_TRANSITORIA}%`)
    .lt("received_at", cutoff)
    .order("received_at", { ascending: true })
    .limit(BATCH);
  if (error) throw new Error(`query_failed: ${error.message}`);

  const rows = (data ?? []) as RowArchived[];
  const r: ResultadoDoReplay = { lidas: rows.length, processadas: 0, ainda_falhando: 0, desistidas: 0 };
  let failuresConsecutive = 0;

  for (const rowLocal2 of rows) {
    if (failuresConsecutive >= FAILURES_CONSECUTIVE_TO_STOP) break;

    const contract = rowLocal2.payload_parsed
      ? conferirContratoWaha(rowLocal2.payload_parsed as WahaRoteamento)
      : null;
    if (!contract || !contract.ok) {
      await giveUp(admin, rowLocal2, r, {
        motivo: "replay: file without a readable body",
        tentativas: rowLocal2.attempts,
        avisar: true,
      });
      continue;
    }

    const base = () =>
      admin
        .from("channel_sessions")
        .select(
          "id, organization_id, waha_session_name, webhook_secret_encrypted, status, is_warmup_complete, warmup_started_at",
        )
        .eq("id", rowLocal2.channel_session_id ?? "")
        .eq("organization_id", rowLocal2.organization_id);
    const { data: session, error: sessErr } = await queryTolerantToMissingArchived(
      () => base().is(ARCHIVED_AT, null).maybeSingle(),
      () => base().maybeSingle(),
    );
    if (sessErr) {
      failuresConsecutive += 1;
      r.ainda_falhando += 1;
      continue;
    }
    if (!session) {
      await giveUp(admin, rowLocal2, r, {
        motivo: "replay: channel nonexistent or archived",
        tentativas: rowLocal2.attempts,
        avisar: false,
      });
      continue;
    }

    const outcomeLocal = await processarEventoWaha(admin, session, contract.envelope, requestId, rowLocal2.id);
    if (outcomeLocal === "tentar_de_novo") {
      failuresConsecutive += 1;
      const attemptsLocal2 = rowLocal2.attempts + 1;
      if (attemptsLocal2 >= MAX_TENTATIVAS) {
        await giveUp(admin, rowLocal2, r, {
          motivo: rowLocal2.error_message ?? "transitoria",
          tentativas: attemptsLocal2,
          avisar: true,
        });
      } else {
        await admin.from("webhook_events_log").update({ attempts: attemptsLocal2 }).eq("id", rowLocal2.id);
        r.ainda_falhando += 1;
      }
      continue;
    }
    failuresConsecutive = 0;
    if (outcomeLocal === "processado") r.processadas += 1;
    else r.desistidas += 1;
  }
  return r;
}
