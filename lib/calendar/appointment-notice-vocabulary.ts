
export const APPOINTMENT_DELIVERY_STATUSES = [
  "pendente",
  "enviado",
  "falhou",
  "cancelado",
  "para_o_resumo",
  "no_resumo",
] as const;
export type AppointmentDeliveryStatus = (typeof APPOINTMENT_DELIVERY_STATUSES)[number];

export const APPOINTMENT_DELIVERY_TYPES = ["aviso", "resumo", "lembrete"] as const;
export type AppointmentDeliveryType = (typeof APPOINTMENT_DELIVERY_TYPES)[number];

export const APPOINTMENT_DELIVERY_TARGETS = ["numero", "grupo"] as const;
export type AppointmentDeliveryTarget = (typeof APPOINTMENT_DELIVERY_TARGETS)[number];

export const APPOINTMENT_NOTICE_EVENTS = [
  "appointment.created",
  "appointment.rescheduled",
  "appointment.cancelled",
] as const;
export type AppointmentNoticeEvent = (typeof APPOINTMENT_NOTICE_EVENTS)[number];

export const APPOINTMENT_STATUS_PHRASE = {
  pendente: "Waiting to send",
  enviado: "Sent",
  falhou: "Not sent",
  cancelado: "Canceled",
  para_o_resumo: "Goes in the 7 a.m. summary",
  no_resumo: "Included in the 7 a.m. summary",
} as const satisfies Record<AppointmentDeliveryStatus, string>;
