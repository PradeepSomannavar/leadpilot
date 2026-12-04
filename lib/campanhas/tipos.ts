

export const STATUS_DA_CAMPANHA = [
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

export type StatusDaCampanha = (typeof STATUS_DA_CAMPANHA)[number];


export const MODOS_DA_MENSAGEM = ["text", "template", "email"] as const;

export type ModoDaMensagem = (typeof MODOS_DA_MENSAGEM)[number];


export const VELOCIDADES_DA_CAMPANHA = ["gradual", "rapida", "transmissao"] as const;

export type VelocidadeDaCampanha = (typeof VELOCIDADES_DA_CAMPANHA)[number];

export function ehVelocidadeDaCampanha(v: unknown): v is VelocidadeDaCampanha {
  return typeof v === "string" && (VELOCIDADES_DA_CAMPANHA as readonly string[]).includes(v);
}

export const STATUS_DO_DESTINATARIO = [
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

export type StatusDoDestinatario = (typeof STATUS_DO_DESTINATARIO)[number];


export const TERMINAIS_DE_DESPACHO: ReadonlySet<StatusDoDestinatario> = new Set([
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


export const MOTIVOS_DE_EXCLUSAO = [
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

export type MotivoDeExclusao = (typeof MOTIVOS_DE_EXCLUSAO)[number];


export const TEXTO_DA_EXCLUSAO: Record<MotivoDeExclusao, string> = {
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
