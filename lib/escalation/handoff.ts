
import { z } from "zod";

import { sanitizeLeadText } from "./sanitize-lead-text";


export const HANDOFF_ENGINES = ["engine", "crm"] as const;
export type HandoffEngine = (typeof HANDOFF_ENGINES)[number];


export const HANDOFF_SOURCES = [
  "pedido_explicito",
  "opt_out_provavel",
  "ferramenta_do_modelo",
  "teto_de_gasto",
  "caso_escalado",
  "sentimento",
  "legado_pedido",
  "legado_juridico",
  "legado_etapa",
  "legado_confianca",
  "legado_teto",
  "mcp_externo",
  "runtime_nativo",
] as const;
export type HandoffSource = (typeof HANDOFF_SOURCES)[number];


export const HANDOFF_REASONS = [
  "requested_human",
  "suspected_optout",
  "orcamento_de_ia",
  "low_sentiment",
  "low_confidence",
  "critical_stage",
  "legal_mention",
  "refund_mention",
  "caso_escalado",


  "verificacao_manual",


  "restricao_comercial",
] as const;
export type RecordedHandoffReason = (typeof HANDOFF_REASONS)[number];


export const NOTICE_REASONS = [
  "na_fila_canal_fora",
  "falhou_no_envio",
  "sem_telefone",
  "pre_go_live",
  "canal_arquivado",
  "fora_da_janela",
] as const;
export type NoticeReason = (typeof NOTICE_REASONS)[number];


export const FRASE_DO_MOTIVO = {
  requested_human: "The client asked to speak with a person",
  suspected_optout: "The client appears to have asked to stop receiving messages",
  orcamento_de_ia: "The AI spending limit was reached — the client didn't ask for a person",
  low_sentiment: "The client showed irritation in the conversation",
  low_confidence: "The assistant wasn't confident enough to respond",
  critical_stage: "The deal reached a stage that requires a person",
  legal_mention: "The conversation touched on a legal matter",
  refund_mention: "The conversation touched on a refund",
  caso_escalado: "Someone on the team escalated a conversation",
  verificacao_manual: "An automated flow collected data and handed the conversation over for human review",
  restricao_comercial: "The pricing and negotiation lock blocked the reply",
} satisfies Record<RecordedHandoffReason, string>;


export const JEV_MARKER = "(detected by Jev)";


export const JEV_PERCEIVED_REASON = `${FRASE_DO_MOTIVO.low_sentiment} ${JEV_MARKER}`;


export const NOTICE_REASON_PHRASE = {
  na_fila_canal_fora: "The message stayed queued because the channel is down",
  falhou_no_envio: "The channel rejected the alert message",
  sem_telefone: "The contact has no phone number on file",
  pre_go_live: "The number is still warming up and isn't sending messages",
  canal_arquivado: "This conversation's channel was archived",
  fora_da_janela: "We're outside the hours when this channel sends messages",
} satisfies Record<NoticeReason, string>;


export const MIN_BRIEFING_LENGTH =
  "No running summary yet (recent conversation) — open the conversation in the CRM for the full context.";


export const handoffAttemptSchema = z.object({
  o_que: z.string().trim().min(1).max(280),
  desfecho: z.string().trim().min(1).max(280).optional(),
});
export type HandoffAttempt = z.infer<typeof handoffAttemptSchema>;


export const handoffAttemptsSchema = z.array(handoffAttemptSchema).max(10);




export interface HandoffNoticeOutcome {
  avisado: boolean;

  motivoCodigo?: NoticeReason | null;
}


export type CustomerNoticeOutcome =
  | { avisado: true }
  | { avisado: false; porque: string; motivoCodigo?: NoticeReason };


export interface NewHandoff {
  organizationId: string;
  contactId: string;
  conversationId: string;

  casoId?: string | null;
  motor: HandoffEngine;
  origem: HandoffSource;
  motivoCodigo: RecordedHandoffReason;

  briefing: {
    body: string;
    title: string | null;
    notes: string | null;
    content: string | null;
    tentativas: readonly HandoffAttempt[];
  };

  aviso?: HandoffNoticeOutcome | null;
}


const CAPS_FROM_HANDOFF = { title: 300, notes: 2000, content: 1200, body: 8000 } as const;


export interface HandoffRow {
  organization_id: string;
  contact_id: string;
  conversation_id: string;
  caso_id: string | null;
  motor: HandoffEngine;
  origem: HandoffSource;
  motivo_codigo: RecordedHandoffReason;
  title: string | null;
  body: string;
  notes: string | null;
  content: string | null;
  tentativas: HandoffAttempt[];
  cliente_avisado: boolean | null;
  aviso_motivo_codigo: NoticeReason | null;
}


export function prepareHandoffRow(p: NewHandoff): HandoffRow {
  const attempts = handoffAttemptsSchema.parse(p.briefing.tentativas ?? []);
  const bodyLocal = p.briefing.body.trim();
  return {
    organization_id: p.organizationId,
    contact_id: p.contactId,
    conversation_id: p.conversationId,
    caso_id: p.casoId ?? null,
    motor: p.motor,
    origem: p.origem,
    motivo_codigo: p.motivoCodigo,
    title: sanitizeLeadText(p.briefing.title, CAPS_FROM_HANDOFF.title),

    body: (bodyLocal === "" ? MIN_BRIEFING_LENGTH : bodyLocal).slice(0, CAPS_FROM_HANDOFF.body),
    notes: sanitizeLeadText(p.briefing.notes, CAPS_FROM_HANDOFF.notes),
    content: sanitizeLeadText(p.briefing.content, CAPS_FROM_HANDOFF.content),
    tentativas: attempts,
    cliente_avisado: p.aviso == null ? null : p.aviso.avisado,
    aviso_motivo_codigo:
      p.aviso == null || p.aviso.avisado ? null : (p.aviso.motivoCodigo ?? null),
  };
}



const DB_COLUMNS_FROM_HANDOFF = [
  "organization_id",
  "contact_id",
  "conversation_id",
  "case_id",
  "engine",
  "origin",
  "reason_code",
  "title",
  "body",
  "notes",
  "content",
  "attempts",
  "customer_notified",
  "notice_reason_code",
] as const;

const ORIGIN_TO_DB: Record<string, string> = {
  caso_escalado: "case_escalated",
  ferramenta_do_modelo: "model_tool",
  legado_confianca: "legacy_confidence",
  legado_etapa: "legacy_stage",
  legado_juridico: "legacy_legal",
  legado_pedido: "legacy_request",
  legado_teto: "legacy_cap",
  mcp_externo: "external_mcp",
  opt_out_provavel: "suspected_optout",
  pedido_explicito: "explicit_request",
  runtime_nativo: "native_runtime",
  sentimento: "sentiment",
  teto_de_gasto: "spending_cap",
};

const REASON_TO_DB: Record<string, string> = {
  caso_escalado: "case_escalated",
  orcamento_de_ia: "ai_budget",
  restricao_comercial: "commercial_restriction",
  verificacao_manual: "manual_review",
};

const NOTICE_REASON_TO_DB: Record<string, string> = {
  canal_arquivado: "channel_archived",
  falhou_no_envio: "send_failed",
  fora_da_janela: "outside_sending_window",
  na_fila_canal_fora: "queued_channel_down",
  sem_telefone: "no_phone",
};

function handoffRowToDb(linha: HandoffRow): Record<string, unknown> {
  return {
    organization_id: linha.organization_id,
    contact_id: linha.contact_id,
    conversation_id: linha.conversation_id,
    case_id: linha.caso_id,
    engine: linha.motor,
    origin: ORIGIN_TO_DB[linha.origem] ?? linha.origem,
    reason_code: REASON_TO_DB[linha.motivo_codigo] ?? linha.motivo_codigo,
    title: linha.title,
    body: linha.body,
    notes: linha.notes,
    content: linha.content,
    attempts: linha.tentativas,
    customer_notified: linha.cliente_avisado,
    notice_reason_code: linha.aviso_motivo_codigo
      ? (NOTICE_REASON_TO_DB[linha.aviso_motivo_codigo] ?? linha.aviso_motivo_codigo)
      : null,
  };
}


interface EnginePool {
  query(text: string, values?: readonly unknown[]): Promise<unknown>;
}

interface CrmClient {
  from(table: string): {
    insert(linha: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  };
}

export type HandoffResult = { gravada: true } | { gravada: false; erro: string };


export async function recordHandoff(
  db: EnginePool | CrmClient,
  p: NewHandoff,
): Promise<HandoffResult> {
  let linha: HandoffRow;
  try {
    linha = prepareHandoffRow(p);
  } catch (err) {


    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "payload_invalido" };
  }

  const dbRow = handoffRowToDb(linha);
  try {
    if (typeof (db as EnginePool).query === "function") {
      const valuesLocal = DB_COLUMNS_FROM_HANDOFF.map((c) =>
        c === "attempts" ? JSON.stringify(dbRow.attempts) : dbRow[c],
      );
      await (db as EnginePool).query(
        `insert into customer_service_handoffs (${DB_COLUMNS_FROM_HANDOFF.join(", ")})
         values (${DB_COLUMNS_FROM_HANDOFF.map((_, i) => `$${i + 1}`).join(", ")})`,
        valuesLocal,
      );
      return { gravada: true };
    }
    const { error } = await (db as CrmClient)
      .from("customer_service_handoffs")
      .insert(dbRow);
    if (error) return { gravada: false, erro: error.message.slice(0, 200) };
    return { gravada: true };
  } catch (err) {
    return { gravada: false, erro: err instanceof Error ? err.message.slice(0, 200) : "erro_desconhecido" };
  }
}


export function shortNoticeBody(
  input: {
    motivoCodigo: RecordedHandoffReason;
    aviso?: HandoffNoticeOutcome | null;
    percebidoPeloJev?: boolean;
  },
  translateText: (texto: string) => string,
): string {
  const motivo = translateText(FRASE_DO_MOTIVO[input.motivoCodigo]);
  const parts = [input.percebidoPeloJev === true ? `${motivo} ${translateText(JEV_MARKER)}` : motivo];
  const linha = customerNoticeLine(input.aviso, translateText);
  if (linha !== null) parts.push(linha);
  parts.push(translateText("Open the conversation to see the context."));
  return parts.join(" · ");
}


export function customerNoticeLine(
  aviso: HandoffNoticeOutcome | null | undefined,
  translateTextLocal: (texto: string) => string,
): string | null {
  if (aviso == null) return null;
  if (aviso.avisado) return translateTextLocal("The client HAS ALREADY been notified that a person will take over.");
  if (aviso.motivoCodigo === "na_fila_canal_fora") {
    return translateTextLocal("The alert stayed queued (the channel is down) — the client hasn't received it yet.");
  }
  const because =
    aviso.motivoCodigo == null
      ? translateTextLocal("unknown reason")
      : translateTextLocal(NOTICE_REASON_PHRASE[aviso.motivoCodigo]);
  return `⚠️ ${translateTextLocal("The client was NOT notified")} (${because}) — ${translateTextLocal("they're waiting without knowing.")}`;
}


export function reasonCodeFromText(texto: string | null | undefined): RecordedHandoffReason {
  const raw = (texto ?? "").trim();
  return (HANDOFF_REASONS as readonly string[]).includes(raw)
    ? (raw as RecordedHandoffReason)
    : "low_confidence";
}
