
export const STATUS_DA_ENTREGA_DE_AGENDAMENTO = [
  "pendente",
  "enviado",
  "falhou",
  "cancelado",
  "para_o_resumo",
  "no_resumo",
] as const;
export type StatusDaEntregaDeAgendamento = (typeof STATUS_DA_ENTREGA_DE_AGENDAMENTO)[number];

export const TIPOS_DA_ENTREGA_DE_AGENDAMENTO = ["aviso", "resumo", "lembrete"] as const;
export type TipoDaEntregaDeAgendamento = (typeof TIPOS_DA_ENTREGA_DE_AGENDAMENTO)[number];

export const ALVOS_DA_ENTREGA_DE_AGENDAMENTO = ["numero", "grupo"] as const;
export type AlvoDaEntregaDeAgendamento = (typeof ALVOS_DA_ENTREGA_DE_AGENDAMENTO)[number];

export const EVENTOS_DO_AVISO_DE_AGENDAMENTO = [
  "appointment.created",
  "appointment.rescheduled",
  "appointment.cancelled",
] as const;
export type EventoDoAvisoDeAgendamento = (typeof EVENTOS_DO_AVISO_DE_AGENDAMENTO)[number];

export const FRASE_DO_STATUS_DE_AGENDAMENTO = {
  pendente: "Waiting to send",
  enviado: "Sent",
  falhou: "Not sent",
  cancelado: "Canceled",
  para_o_resumo: "Goes in the 7 a.m. summary",
  no_resumo: "Included in the 7 a.m. summary",
} as const satisfies Record<StatusDaEntregaDeAgendamento, string>;
