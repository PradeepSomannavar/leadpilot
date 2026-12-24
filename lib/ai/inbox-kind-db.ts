// DB values are English since W3-03; internal code keeps its existing vocabulary
// until the later caller migration, so every direct PostgREST/SQL boundary in
// lib/ai translates here. (The shared repository helper handles its own writer.)

export const INBOX_KIND_TO_DB = {
  assinatura_desconectada: "subscription_disconnected",
  aviso_de_caso_nao_entregue: "case_notice_undelivered",
  canal_mudo_sem_numero: "silent_channel_without_number",
  canal_pausado: "channel_paused",
  cliente_sem_resposta_na_queda: "customer_unanswered_during_outage",
  cobranca: "billing",
  conhecimento_nao_indexado: "knowledge_not_indexed",
  email_de_login_trocado: "login_email_changed",
  followup_sem_agente: "followup_without_agent",
  jev_parar_de_receber: "jev_opt_out_request",
  jev_pedido_de_humano: "jev_human_request",
  midia_nao_lida: "unread_media",
  org_reativada: "org_reactivated",
  proposta_pronta_para_revisao: "proposal_ready_for_review",
  proposta_travada: "proposal_send_stuck",
  recuperacao_da_queda: "outage_recovery",
  routing_ia_wait_expired: "routing_ai_wait_expired",
} as const;

const INBOX_KIND_FROM_DB: Record<string, string> = Object.fromEntries(
  Object.entries(INBOX_KIND_TO_DB).map(([internal, stored]) => [stored, internal]),
);

export const INBOX_REF_KIND_TO_DB = {
  agenda_reminder_sender: "calendar_reminder_sender",
  plano: "plan",
} as const;

const INBOX_REF_KIND_FROM_DB: Record<string, string> = Object.fromEntries(
  Object.entries(INBOX_REF_KIND_TO_DB).map(([internal, stored]) => [stored, internal]),
);

export function inboxKindToDb(kind: string): string {
  return Object.hasOwn(INBOX_KIND_TO_DB, kind)
    ? INBOX_KIND_TO_DB[kind as keyof typeof INBOX_KIND_TO_DB]
    : kind;
}

export function inboxKindFromDb(kind: string): string {
  return INBOX_KIND_FROM_DB[kind] ?? kind;
}

export function inboxRefKindToDb(kind: string): string {
  return Object.hasOwn(INBOX_REF_KIND_TO_DB, kind)
    ? INBOX_REF_KIND_TO_DB[kind as keyof typeof INBOX_REF_KIND_TO_DB]
    : kind;
}

export function inboxRefKindFromDb(kind: string | null): string | null {
  if (kind === null) return null;
  return INBOX_REF_KIND_FROM_DB[kind] ?? kind;
}
