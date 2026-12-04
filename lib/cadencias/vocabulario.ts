

export const CADENCE_STATUSES = ["rascunho", "ativa", "pausada"] as const;

export const ENROLLMENT_STATUSES = ["ativa", "concluida", "parada"] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

export const ENROLLMENT_SOURCES = ["manual", "tag"] as const;
export type EnrollmentSource = (typeof ENROLLMENT_SOURCES)[number];

export const STOP_REASONS = [
  "respondeu",
  "bounce",
  "descadastro",
  "ganho_ou_perdido",
  "manual",
  "sem_email",
  "falha",
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export const CADENCE_EVENT_TYPES = [
  "inscrito",
  "reinscrito",
  "email_enviado",
  "email_falhou",
  "aberto",
  "clicado",
  "descadastrou",
  "ramo_sim",
  "ramo_nao",
  "tarefa_criada",
  "parada",
  "concluida",
  "limite_diario_atingido",
] as const;
export type CadenceEventType = (typeof CADENCE_EVENT_TYPES)[number];
