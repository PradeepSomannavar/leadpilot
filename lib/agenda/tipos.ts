
import type { ActivityType } from "@/lib/leads/activity-vocabulary";

export const CATEGORIAS_DE_AGENDAMENTO = [
  "consulta",
  "procedimento",
  "retorno",
  "visita",
  "vistoria",
  "reuniao",
  "call",
  "orcamento",
  "demonstracao",
  "outro",
] as const;
export type CategoriaDeAgendamento = (typeof CATEGORIAS_DE_AGENDAMENTO)[number];

export const ROTULO_DA_CATEGORIA: Record<CategoriaDeAgendamento, string> = {
  consulta: "Consultation",
  procedimento: "Procedure",
  retorno: "Follow-up",
  visita: "Visit",
  vistoria: "Inspection",
  reuniao: "Meeting",
  call: "Call",
  orcamento: "Budget",
  demonstracao: "Demo",
  outro: "Other",
};

export const LOCAIS_DE_AGENDAMENTO = [
  "in_person",
  "phone",
  "whatsapp",
  "video_link",
  "google_meet",
] as const;
export type LocalDeAgendamento = (typeof LOCAIS_DE_AGENDAMENTO)[number];

export const ROTULO_DO_LOCAL: Record<LocalDeAgendamento, string> = {
  in_person: "In person",
  phone: "Phone",
  whatsapp: "WhatsApp",
  video_link: "Video link",
  google_meet: "Google Meet",
};

export const CAMPO_EXIGIDO_PELO_LOCAL: Record<LocalDeAgendamento, "endereco" | "url" | null> = {
  in_person: "endereco",
  phone: null,
  whatsapp: null,
  video_link: "url",
  google_meet: null,
};

export const SITUACOES_DO_AGENDAMENTO = [
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
] as const;
export type SituacaoDoAgendamento = (typeof SITUACOES_DO_AGENDAMENTO)[number];

export const ROTULO_DA_SITUACAO: Record<SituacaoDoAgendamento, string> = {
  pending: "Awaiting confirmation",
  confirmed: "Confirmed",
  cancelled: "Canceled",
  completed: "Completed",
  no_show: "Didn't show up",
};

export const SITUACAO_SEGURA_O_LEAD: Record<SituacaoDoAgendamento, boolean> = {
  pending: true,
  confirmed: true,
  cancelled: false,
  completed: false,
  no_show: false,
};

export const SITUACOES_VIVAS: readonly SituacaoDoAgendamento[] =
  SITUACOES_DO_AGENDAMENTO.filter((s) => SITUACAO_SEGURA_O_LEAD[s]);

export const AUTORES_DO_AGENDAMENTO = ["user", "ai", "system", "contact", "sync"] as const;
export type AutorDoAgendamento = (typeof AUTORES_DO_AGENDAMENTO)[number];

export const ROTULO_DO_AUTOR: Record<AutorDoAgendamento, string> = {
  user: "Booked by the team",
  ai: "Booked by the AI agent",
  system: "Booked by the system",
  contact: "Booked by the customer",
  sync: "Came from the connected calendar",
};

export const ORIGENS_DO_AGENDAMENTO = ["ui", "mcp", "google_sync", "public_page"] as const;
export type OrigemDoAgendamento = (typeof ORIGENS_DO_AGENDAMENTO)[number];

export const SITUACOES_DA_CONEXAO = [
  "connecting",
  "healthy",
  "token_expired",
  "scope_missing",
  "disconnected",
  "rate_limited",
  "error",
] as const;
export type SituacaoDaConexao = (typeof SITUACOES_DA_CONEXAO)[number];

export const ROTULO_DA_SITUACAO_DA_CONEXAO: Record<SituacaoDaConexao, string> = {
  connecting: "Connecting",
  healthy: "Connected",
  token_expired: "Reconnect your calendar",
  scope_missing: "Calendar permission missing",
  disconnected: "Desconectada",
  rate_limited: "Google asked to wait",
  error: "With error",
};

export const CONEXAO_CONTA_COMO_OCUPACAO: Record<SituacaoDaConexao, boolean> = {
  connecting: false,
  healthy: true,
  rate_limited: true,
  token_expired: true,
  scope_missing: true,
  disconnected: false,
  error: true,
};

export const CONEXOES_QUE_NAO_CONTAM: readonly SituacaoDaConexao[] =
  SITUACOES_DA_CONEXAO.filter((s) => !CONEXAO_CONTA_COMO_OCUPACAO[s]);

export const PROVEDORES_DE_AGENDA = ["google_calendar"] as const;
export type ProvedorDeAgenda = (typeof PROVEDORES_DE_AGENDA)[number];

export const PROVEDOR_GOOGLE: ProvedorDeAgenda = "google_calendar";

export const TRANSPARENCIAS_EXTERNAS = ["opaque", "transparent"] as const;
export type TransparenciaExterna = (typeof TRANSPARENCIAS_EXTERNAS)[number];

export const SITUACOES_EXTERNAS = ["confirmed", "tentative", "cancelled"] as const;
export type SituacaoExterna = (typeof SITUACOES_EXTERNAS)[number];

export const ALVO_DE_VINCULO_DO_AGENDAMENTO = "appointment" as const;
export const VINCULO_DE_AGENDAMENTO = "scheduled" as const;

export const ENTIDADE_DO_AGENDAMENTO = "calendar_appointment" as const;

export const NOME_GENERICO_DO_TIPO = "Appointment" as const;

export const ATIVIDADES_DA_AGENDA = [
  "appointment_scheduled",
  "appointment_rescheduled",
  "appointment_cancelled",
  "appointment_completed",
  "appointment_no_show",
] as const satisfies readonly ActivityType[];
export type AtividadeDaAgenda = (typeof ATIVIDADES_DA_AGENDA)[number];


export const TRILHAS_DA_AGENDA = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type TrilhaDaAgenda = (typeof TRILHAS_DA_AGENDA)[number];

export function trilhaPadraoDoMembro(userId: string): TrilhaDaAgenda {
  let sum = 0;
  for (let i = 0; i < userId.length; i += 1) {
    sum = (sum * 31 + userId.charCodeAt(i)) % 1_000_003;
  }
  const trail = TRILHAS_DA_AGENDA[sum % TRILHAS_DA_AGENDA.length];
  return trail ?? TRILHAS_DA_AGENDA[0];
}

export function trilhasDaEquipe(userIds: readonly string[]): Map<string, TrilhaDaAgenda> {
  const result = new Map<string, TrilhaDaAgenda>();
  const occupied = new Set<TrilhaDaAgenda>();
  for (const id of [...userIds].sort()) {
    if (result.has(id)) continue;
    const start = TRILHAS_DA_AGENDA.indexOf(trilhaPadraoDoMembro(id));
    let chosen = trilhaPadraoDoMembro(id);
    for (let step = 0; step < TRILHAS_DA_AGENDA.length; step += 1) {
      const candidate = TRILHAS_DA_AGENDA[(start + step) % TRILHAS_DA_AGENDA.length];
      if (candidate !== undefined && !occupied.has(candidate)) {
        chosen = candidate;
        break;
      }
    }
    occupied.add(chosen);
    result.set(id, chosen);
  }
  return result;
}
