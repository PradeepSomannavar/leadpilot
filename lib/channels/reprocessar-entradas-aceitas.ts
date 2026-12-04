import { ARCHIVED_AT, queryTolerantToMissingArchived } from "@/lib/channels/archived";
import {
  avisoDaMensagemDoNumeroOficial,
  type EfeitoDoEvento,
  MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
  MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
} from "@/lib/event-log/aviso-de-evento-morto";
import { logger } from "@/lib/logger";
import { ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import type { createAdminClient } from "@/lib/supabase/admin";

import { fecharArquivoDoWebhook, marcarArquivoDoWebhookComoMorto } from "./arquivo-de-webhook";
import { processarEntradaAceita, registrarFalhaDaEntrada } from "./entrada-aceita";
import { CANAIS_QUE_RESPONDEM_ANTES, mensagemDaEntradaAceita, type InboundWebhookInput } from "./inbound";
import { aplicarEfeitosDaRecuperacao, aplicarOptOutPendente, type EntradaDaRecuperacao } from "./pos-entrada";
import { MAX_TENTATIVAS, type ResultadoDoReplay } from "./reprocessar-arquivo-de-webhook";
import { contatoConhecidoDaEntrada, despachoJaPedido } from "./zernio/ingest";
import type { ZernioInboundMessage } from "./zernio/webhook";

export const ESPERA_DA_ENTRADA_MS = 5 * 60 * 1000;
export const JANELA_DA_ENTRADA_MS = 6 * 60 * 60 * 1000;
export const PRAZO_DA_RODADA_MS = 20_000;
const BATCH = 10;
const FAILURES_CONSECUTIVE_TO_STOP = 3;
const COLUMNS_OF_ROW = "id, organization_id, channel_session_id, raw_body, payload_parsed, attempts, error_message";
const SOURCE_OF_EFFECTS = "entrada_vencida";

type Admin = ReturnType<typeof createAdminClient>;

interface RowAccepts {
  id: string;
  organization_id: string;
  channel_session_id: string | null;
  raw_body: string | null;
  payload_parsed: unknown;
  attempts: number;
  error_message: string | null;
}

function eventOf(row: RowAccepts): string {
  const p = row.payload_parsed;
  const e = p && typeof p === "object" ? (p as Record<string, unknown>).event : null;
  return typeof e === "string" && e.length > 0 ? e : "webhook";
}

async function respectRequestOfExit(admin: Admin, rowLocal: RowAccepts): Promise<void> {
  const msg = rowLocal.raw_body ? mensagemDaEntradaAceita(rowLocal.raw_body) : null;
  if (msg?.direction !== "inbound" || !ehPedidoDeOptOut(msg.text)) return;
  const contact = await contatoConhecidoDaEntrada(admin, rowLocal.organization_id, rowLocal.channel_session_id, msg);
  if (!contact) return;
  await aplicarOptOutPendente(admin, {
    organizationId: rowLocal.organization_id,
    contactId: contact.contactId,
    conversationId: contact.conversationId,
    texto: msg.text,
    requestId: `entrada-perdida:${rowLocal.id}`,
    origem: SOURCE_OF_EFFECTS,
  });
}

async function giveUp(
  admin: Admin,
  rowLocal2: RowAccepts,
  r: ResultadoDoReplay,
  outcome: { motivo: string; tentativas: number; aviso?: string },
): Promise<void> {
  try {
    await respectRequestOfExit(admin, rowLocal2);
  } catch (err) {
    logger.error("[webhook-replay] pedido de sair não gravado: a linha fica para a rodada seguinte", {
      log_id: rowLocal2.id,
      detail: err instanceof Error ? err.message : String(err),
    });
    r.ainda_falhando += 1;
    return;
  }
  const result = await marcarArquivoDoWebhookComoMorto(
    admin,
    rowLocal2,
    { status: "received", attempts: outcome.tentativas },
    outcome,
  );
  if (result === "falhou") r.ainda_falhando += 1;
  if (result !== "gravado") return;
  r.desistidas += 1;
  if (outcome.aviso !== undefined) {
    await notifyMessageLost(admin, rowLocal2, outcome.tentativas, outcome.aviso);
  }
}

async function notifyMessageLost(
  admin: Admin,
  rowLocal3: RowAccepts,
  attemptsLocal: number,
  reason: string,
  effect: EfeitoDoEvento = MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
): Promise<void> {
  try {
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", rowLocal3.organization_id)
      .eq("kind", "event_dead")
      .eq("status", "open")
      .eq("title", effect.titulo)
      .limit(1)
      .maybeSingle();
    if (alreadyOpen) return;
    const { title, body } = avisoDaMensagemDoNumeroOficial({ eventType: eventOf(rowLocal3), tentativas: attemptsLocal, motivo: reason }, effect);
    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: rowLocal3.organization_id,
      kind: "event_dead",
      severity: "critical",
      title,
      body,
    });
    if (error && error.code !== "23505") {
      logger.error("[webhook-replay] aviso na Central falhou", {
        organization_id: rowLocal3.organization_id,
        detail: error.message,
      });
    }
  } catch (err) {
    logger.error("[webhook-replay] aviso na Central falhou", {
      organization_id: rowLocal3.organization_id,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

async function sessionOfRow(admin: Admin, rowLocal4: RowAccepts): Promise<InboundWebhookInput["session"] | null> {
  const base = () =>
    admin
      .from("channel_sessions")
      .select("id, organization_id, provider, display_name, phone_number")
      .eq("id", rowLocal4.channel_session_id ?? "")
      .eq("organization_id", rowLocal4.organization_id);
  const { data, error } = await queryTolerantToMissingArchived(
    () => base().is(ARCHIVED_AT, null).maybeSingle(),
    () => base().maybeSingle(),
  );
  if (error) throw new Error(`session not read: ${error.message}`);
  return (data as InboundWebhookInput["session"] | null) ?? null;
}

interface MessageStored {
  id: string;
  conversation_id: string;
  contact_id: string;
  direction: string;
  sent_at: string;
}

async function messageStored(
  admin: Admin,
  rowLocal5: RowAccepts,
  msg: ZernioInboundMessage | null,
): Promise<MessageStored | null> {
  if (!msg) return null;
  const { data, error } = await admin
    .from("messages")
    .select("id, conversation_id, contact_id, direction, sent_at")
    .eq("organization_id", rowLocal5.organization_id)
    .eq("external_id", msg.externalId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`message not read: ${error.message}`);
  return data as MessageStored | null;
}

async function runEffectsWithoutAi(
  admin: Admin,
  rowLocal6: RowAccepts,
  msg: ZernioInboundMessage,
  stored: MessageStored,
): Promise<boolean> {
  if (stored.direction !== "inbound") return false;
  if (await despachoJaPedido(admin, rowLocal6.organization_id, stored.id)) return false;

  const entry: EntradaDaRecuperacao = {
    organizationId: rowLocal6.organization_id,
    contactId: stored.contact_id,
    conversationId: stored.conversation_id,
    messageId: stored.id,
    channelSessionId: rowLocal6.channel_session_id ?? "",
    texto: msg.text,
    nomeDoContato: msg.identity.displayName,
    requestId: `entrada-vencida:${rowLocal6.id}`,
    origem: SOURCE_OF_EFFECTS,
    enviadaEm: stored.sent_at,
    previa: (msg.text ?? "").slice(0, 200),
  };
  await aplicarOptOutPendente(admin, entry);
  await aplicarEfeitosDaRecuperacao(admin, { ...entry, optOutJaTratado: true });
  await notifyMessageLost(
    admin,
    rowLocal6,
    rowLocal6.attempts,
    "past the reprocessing window with the message saved and without the dispatch request",
    MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
  );
  return true;
}

async function closeExpiredItems(admin: Admin, since: string, r: ResultadoDoReplay): Promise<void> {
  const { data, error } = await admin
    .from("webhook_events_log")
    .select(COLUMNS_OF_ROW)
    .in("provider", [...CANAIS_QUE_RESPONDEM_ANTES])
    .eq("status", "received")
    .eq("valid_signature", true)
    .lt("received_at", since)
    .order("received_at", { ascending: true })
    .limit(BATCH);
  if (error) {
    logger.warn("[webhook-replay] entradas vencidas não lidas", { detail: error.message });
    return;
  }

  for (const rowLocal7 of (data ?? []) as RowAccepts[]) {
    r.lidas += 1;
    const msg = rowLocal7.raw_body ? mensagemDaEntradaAceita(rowLocal7.raw_body) : null;
    let storedLocal: MessageStored | null;
    let ranWithoutAi: boolean;
    try {
      storedLocal = await messageStored(admin, rowLocal7, msg);
      ranWithoutAi = storedLocal !== null && msg !== null && (await runEffectsWithoutAi(admin, rowLocal7, msg, storedLocal));
    } catch (err) {
      logger.warn("[webhook-replay] entrada vencida não conferida", {
        log_id: rowLocal7.id,
        detail: err instanceof Error ? err.message : String(err),
      });
      continue;
    }
    if (storedLocal) {
      await fecharArquivoDoWebhook(admin, rowLocal7.id, {
        status: "processed",
        validSignature: true,
        erro: ranWithoutAi ? "vencida_efeitos_sem_ia" : "vencida_com_a_mensagem_no_crm",
      });
      r.processadas += 1;
      continue;
    }
    const reasonLocal = "past the reprocessing window without finishing";
    await giveUp(admin, rowLocal7, r, {
      motivo: `replay: ${reasonLocal}`,
      tentativas: rowLocal7.attempts,
      aviso: reasonLocal,
    });
  }
}

export async function reprocessarEntradasAceitas(
  admin: Admin,
  now: Date,
  options: { relogio?: () => number } = {},
): Promise<ResultadoDoReplay> {
  const clock = options.relogio ?? Date.now;
  const start = clock();
  const until = new Date(now.getTime() - ESPERA_DA_ENTRADA_MS).toISOString();
  const sinceLocal = new Date(now.getTime() - JANELA_DA_ENTRADA_MS).toISOString();

  const { data, error } = await admin
    .from("webhook_events_log")
    .select(COLUMNS_OF_ROW)
    .in("provider", [...CANAIS_QUE_RESPONDEM_ANTES])
    .eq("status", "received")
    .eq("valid_signature", true)
    .gte("received_at", sinceLocal)
    .lt("received_at", until)
    .order("received_at", { ascending: true })
    .limit(BATCH);
  if (error) throw new Error(`query_failed: ${error.message}`);

  const rows = (data ?? []) as RowAccepts[];
  const r: ResultadoDoReplay = { lidas: rows.length, processadas: 0, ainda_falhando: 0, desistidas: 0 };
  let failuresConsecutive = 0;

  for (const rowLocal8 of rows) {
    if (failuresConsecutive >= FAILURES_CONSECUTIVE_TO_STOP) break;
    if (clock() - start >= PRAZO_DA_RODADA_MS) break;

    const attemptsLocal2 = rowLocal8.attempts + 1;
    const { data: taken, error: errorOnTake } = await admin
      .from("webhook_events_log")
      .update({ attempts: attemptsLocal2 })
      .eq("id", rowLocal8.id)
      .eq("status", "received")
      .eq("attempts", rowLocal8.attempts)
      .select("id");
    if (errorOnTake) {
      failuresConsecutive += 1;
      r.ainda_falhando += 1;
      continue;
    }
    if (((taken as { id: string }[] | null) ?? []).length === 0) continue;

    const failed = async (detailLocal: string) => {
      failuresConsecutive += 1;
      if (attemptsLocal2 >= MAX_TENTATIVAS) {
        await giveUp(admin, rowLocal8, r, { motivo: detailLocal, tentativas: attemptsLocal2, aviso: detailLocal });
      } else {
        await registrarFalhaDaEntrada(admin, rowLocal8.id, attemptsLocal2, detailLocal);
        r.ainda_falhando += 1;
      }
    };

    if (!rowLocal8.raw_body) {
      await giveUp(admin, rowLocal8, r, {
        motivo: "replay: file without a body",
        tentativas: attemptsLocal2,
        aviso: "file without a body",
      });
      continue;
    }

    let session: InboundWebhookInput["session"] | null;
    try {
      session = await sessionOfRow(admin, rowLocal8);
    } catch (err) {
      await failed(err instanceof Error ? err.message : String(err));
      continue;
    }
    if (!session) {
      await giveUp(admin, rowLocal8, r, { motivo: "replay: channel nonexistent or archived", tentativas: attemptsLocal2 });
      continue;
    }

    const outcomeLocal = await processarEntradaAceita(
      admin,
      { sessao: session, rawBody: rowLocal8.raw_body, arquivoId: rowLocal8.id },
      { retomada: true },
    );
    if (outcomeLocal.tipo === "falhou") {
      await failed(outcomeLocal.detalhe);
      continue;
    }
    failuresConsecutive = 0;
    if (outcomeLocal.tipo === "processada") r.processadas += 1;
    else r.desistidas += 1;
  }
  await closeExpiredItems(admin, sinceLocal, r);
  return r;
}
