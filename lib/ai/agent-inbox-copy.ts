

import type { InboxKind } from "@/lib/agent-engine/db/repository";
import { inboxKindFromDb } from "@/lib/ai/inbox-kind-db";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export type AgentInboxSeverity = "info" | "warn" | "critical";


export const KIND_LABEL = {


  case_stale: "A conversation is waiting for the team's decision",
  appointment_outcome_required:"Confirm attendance at the appointment",
  appointment_recovery_review:"The recovery needs a decision from the team",
  routing_unassigned: "Conversation waiting for an owner",


  routing_ia_wait_expired: "The AI didn't hand off the conversation in time",
  qr_rescan: "WhatsApp connection dropped — you need to scan the QR code again",
  job_dead: "An assistant task failed and stopped retrying",
  event_dead: "An incoming event couldn't be processed",
  budget_exceeded: "The AI budget was reached",
  handoff: "The assistant handed a conversation off to a human",
  promotion_review: "Assistant improvement proposal awaiting your review",
  judge_unaligned: "The quality evaluator needs recalibration",
  followup_dead: "A follow-up flow stopped retrying",
  snooze_expired: "The lead didn't respond within the deadline you set",
  next_action_ambiguous: "Next action with no deal defined — needs your choice",
  risk_backlog_seeded: "Deals that were already stalled — need a decision",
  reactivation_expired: "The suggestion to reconnect has expired — decide",

  capabilities_missing: "A conversation ended without the tools you turned on",


  message_send_stuck: "A reply got stuck and didn't reach the client",
  midia_nao_lida: "The agent couldn't read a photo or audio the client sent",


  canal_mudo_sem_numero: "A channel is in test mode — the AI doesn't respond to anyone on it",


  canal_pausado: "A channel was paused — it neither receives nor sends messages",


  channel_template_review: "A message template changed status in the review",


  channel_template_review_direct: "An official WhatsApp template changed status during review",
  channel_number_alert: "Your WhatsApp number needs attention",


  promise_unfulfilled: "The assistant promised something to a client and no one was left in charge",
  contact_proposal_expired:
    "Information the assistant heard from a client expired without anyone checking it",


  budget_warning: "AI spending went over the alert threshold you set",


  conhecimento_nao_indexado: "A material you uploaded didn't make it into the knowledge base",


  voice_call_missed: "Someone called and no one answered",
  proposal_expired_notice: "A proposal expired without a decision",
  proposal_acceptance_rate_drop: "The proposal acceptance rate dropped",
  proposal_promised_not_created: "A promised proposal wasn't created",


  aviso_de_caso_nao_entregue: "A conversation alert didn't reach the team's WhatsApp",


  followup_sem_agente: "A follow-up is published and isn't triggering",


  jev_pedido_de_humano: "Request to talk to a person, detected by Jev",
  jev_parar_de_receber: "Request to stop receiving messages, detected by Jev",
  proposta_travada: "A proposal got stuck sending and went back to draft",
  proposta_pronta_para_revisao: "A proposal is ready for review",


  org_reativada: "The account was reactivated — there's something to review",

  cobranca: "The company's plan and billing need attention",
  email_de_login_trocado: "A team member's login email was changed",


  task_due: "A task is close to its due date",
  task_overdue: "A task passed its due date without being completed",


  recuperacao_da_queda: "The connection came back from an outage — conversation recovery",

  cliente_sem_resposta_na_queda: "A customer wrote while the number was down and hasn't had a reply yet",


  assinatura_desconectada: "The ChatGPT account disconnected — the AI stopped replying",
  other: "Assistant alert",
} as const satisfies Record<InboxKind, string>;

export const SEVERITY_LABEL: Record<AgentInboxSeverity, string> = {
  info: "informational",
  warn: "attention",
  critical: "critical",
};


export function kindLabel(kind: string, t: (text: string) => string = (text) => text): string {
  return t((KIND_LABEL as Record<string, string>)[inboxKindFromDb(kind)] ?? "Assistant alert");
}


export type UnownedPromise =
  | "operador_sem_ferramentas"
  | "operador_nao_agiu"
  | "operador_nao_rodou";


export function unownedPromiseCopy(
  howMany: number,
  because: UnownedPromise,

  language: Idioma = "en",
): { title: string; body: string } {
  const title =
    howMany === 1
      ? translate("The assistant promised something to the client and no one was left in charge", language)
      : `${howMany} ${translate("promises to the client with no one in charge", language)}`;

  const BODY: Record<UnownedPromise, string> = {
    operador_sem_ferramentas:
      "In this conversation the assistant agreed on something with the client. It doesn't have any capability marked yet to record this in the system, so nothing was scheduled or noted. Open the conversation to see what was agreed — and, on the assistant's screen, mark what it can do.",
    operador_nao_agiu:
      "In this conversation the assistant agreed on something with the client and didn't record any next step for it — there's no follow-up scheduled. Open the conversation, check what was agreed, and decide who'll do it.",
    operador_nao_rodou:
      "In this conversation the assistant agreed on something with the client, and the part that organizes the system didn't run in this conversation. Nothing was scheduled. Open the conversation to see what was agreed and decide who'll do it.",
  };

  return { title, body: translate(BODY[because], language) };
}


export type RecoverySummaryReason =
  | "concluida"
  | "erro"
  | "numero_mudou"
  | "numero_nao_confirmado"
  | "acervo_desligado";

export interface RecoverySummaryData {
  mensagens?: number;
  conversas?: number;

  desde?: string;

  ate?: string;

  erro?: string;
}

const SUMMARY_TITLE: Record<RecoverySummaryReason, string> = {
  concluida: "Conversations from the outage recovered",
  erro: "The recovery of conversations from the outage stopped",


  numero_mudou: "The conversations from the outage weren't recovered",
  numero_nao_confirmado: "The conversations from the outage weren't recovered",
  acervo_desligado: "The conversations from the outage weren't recovered",
};


export function recoverySummaryCopy(
  reason: RecoverySummaryReason,
  data: RecoverySummaryData,
): { title: string; body: string } {
  const BODY: Record<RecoverySummaryReason, string> = {
    concluida:
      `We recovered ${data.mensagens ?? 0} messages from ${data.conversas ?? 0} conversations from the period the number was down (${data.desde ?? ""} to ${data.ate ?? ""}).`,
    erro:
      `The recovery of conversations from the outage stopped: ${data.erro ?? "reason not recorded"}. See Connections.`,
    numero_mudou:
      "The connection's number changed on reconnection. The conversations from the downtime weren't recovered, so as not to bring in messages from another device.",
    numero_nao_confirmado:
      "We couldn't confirm the connection's number after it came back. The conversations from the downtime weren't recovered.",
    acervo_desligado:
      "The connection came back, but \"Keep history\" is turned off on it: there's no way to recover the conversations from the downtime.",
  };
  return { title: SUMMARY_TITLE[reason], body: BODY[reason] };
}

/** O título do aviso por cliente sem resposta: a conversa é a referência, e o nome do cliente não entra (sem PII). */
export const UNANSWERED_CUSTOMER_ON_FAILURE_TITLE =
  "Customer wrote during the outage and hasn't had a reply yet";


export const UNANSWERED_CUSTOMER_ON_FAILURE_BODY =
  "This customer wrote while the number was down and hasn't had a reply yet.";
