

export const CAMPAIGN_STATUSES = [
  "draft",
  "preparing",
  "ready",
  "scheduled",
  "running",
  "paused",
  "completed",
  "cancelled",
  "failed",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];


export const MESSAGE_MODES = ["text", "template", "email"] as const;

export type MessageMode = (typeof MESSAGE_MODES)[number];


export const CAMPAIGN_SPEEDS = ["gradual", "rapida", "transmissao"] as const;

export type CampaignSpeed = (typeof CAMPAIGN_SPEEDS)[number];

export function isCampaignSpeed(v: unknown): v is CampaignSpeed {
  return typeof v === "string" && (CAMPAIGN_SPEEDS as readonly string[]).includes(v);
}

export const RECIPIENT_STATUSES = [
  "pending",
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "replied",
  "failed",
  "skipped",
  "cancelled",
  "opted_out",

  "personal",
] as const;

export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number];


export const TERMINAL_DISPATCH_STATES: ReadonlySet<RecipientStatus> = new Set([
  "sent",
  "delivered",
  "read",
  "replied",
  "failed",
  "skipped",
  "cancelled",
  "opted_out",
  "personal",
]);


export const EXCLUSION_REASONS = [
  "sem_telefone",
  "telefone_invalido",
  "opt_out",
  "anonimizado",
  "recusou_marketing",
  "excluido_manualmente",
  "duplicado",
  "variavel_ausente",
  "ja_em_campanha",
  "suprimido",

  "contato_pessoal",

  "sem_email",
  "email_invalido",
] as const;

export type ExclusionReason = (typeof EXCLUSION_REASONS)[number];


export const EXCLUSION_TEXT: Record<ExclusionReason, string> = {
  sem_telefone: "No phone on file",
  telefone_invalido: "Phone not in a valid format for sending",
  opt_out: "Asked not to receive messages",
  anonimizado: "Anonymized contact (LGPD)",
  recusou_marketing: "Declined to receive business contact",
  excluido_manualmente: "Manually excluded from this campaign",


  duplicado: "Same address as another contact in the list",
  variavel_ausente: "Missing a piece of data the message uses",
  ja_em_campanha: "Already in another campaign that hasn't finished yet",
  suprimido: "Is on the campaign exclusion list",
  contato_pessoal: "Contact marked as personal",
  sem_email: "No email on file",
  email_invalido: "Email not in a sendable format",
};
