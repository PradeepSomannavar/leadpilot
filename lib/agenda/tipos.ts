/** O VOCABULÁRIO DA AGENDA — uma lista por conceito, e o banco espelha esta. */

import type { ActivityType } from "@/lib/leads/activity-vocabulary";

/**
 * O que esta organização marca. Espelha os nichos que o onboarding já usa
 * (`lib/onboarding/pacotes-de-funil.ts`):
 */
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

/** Onde o compromisso acontece — e é isto que decide o que a tela pergunta. */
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

/** O que cada local exige que a pessoa preencha ao marcar. */
export const CAMPO_EXIGIDO_PELO_LOCAL: Record<LocalDeAgendamento, "endereco" | "url" | null> = {
  in_person: "endereco",
  phone: null,
  whatsapp: null,
  video_link: "url",
  google_meet: null,
};

/** O estado do compromisso, na língua de quem usa. */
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

/** As duas situações em que o compromisso ainda está DE PÉ. */
export const SITUACAO_SEGURA_O_LEAD: Record<SituacaoDoAgendamento, boolean> = {
  pending: true,
  confirmed: true,
  cancelled: false,
  completed: false,
  no_show: false,
};

/**
 * As situações em que o compromisso ainda está DE PÉ, derivadas da decisão
 * acima e não escritas à mão.
 */
export const SITUACOES_VIVAS: readonly SituacaoDoAgendamento[] =
  SITUACOES_DO_AGENDAMENTO.filter((s) => SITUACAO_SEGURA_O_LEAD[s]);

/** Quem marcou. */
export const AUTORES_DO_AGENDAMENTO = ["user", "ai", "system", "contact", "sync"] as const;
export type AutorDoAgendamento = (typeof AUTORES_DO_AGENDAMENTO)[number];

export const ROTULO_DO_AUTOR: Record<AutorDoAgendamento, string> = {
  user: "Booked by the team",
  ai: "Booked by the AI agent",
  system: "Booked by the system",
  contact: "Booked by the customer",
  sync: "Came from the connected calendar",
};

/** Por qual porta o agendamento entrou. */
export const ORIGENS_DO_AGENDAMENTO = ["ui", "mcp", "google_sync", "public_page"] as const;
export type OrigemDoAgendamento = (typeof ORIGENS_DO_AGENDAMENTO)[number];

/** O estado da agenda conectada. */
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

/** As situações em que o calendário conectado NÃO deve contar como ocupação. */
export const CONEXAO_CONTA_COMO_OCUPACAO: Record<SituacaoDaConexao, boolean> = {
  // ⚠️ A PERGUNTA NÃO É "esta conexão é confiável?" — É "ALGUÉM NOS PEDIU PARA
  // DEIXAR DE CONTAR?".
  connecting: false, // ainda não houve leitura: não há intervalo a contar
  healthy: true,
  rate_limited: true,
  token_expired: true,
  scope_missing: true,
  disconnected: false, // o único decidido por gente
  error: true,
};

/**
 * As situações em que o calendário conectado NÃO deve contar como ocupação —
 * derivadas da decisão acima, pelo mesmo motivo de `SITUACOES_VIVAS`.
 */
export const CONEXOES_QUE_NAO_CONTAM: readonly SituacaoDaConexao[] =
  SITUACOES_DA_CONEXAO.filter((s) => !CONEXAO_CONTA_COMO_OCUPACAO[s]);

/** Quem fornece a agenda conectada. */
export const PROVEDORES_DE_AGENDA = ["google_calendar"] as const;
export type ProvedorDeAgenda = (typeof PROVEDORES_DE_AGENDA)[number];

/** O provider do Google, para quem CONSULTA — e não só para quem tipa. */
export const PROVEDOR_GOOGLE: ProvedorDeAgenda = "google_calendar";

/** O que o Google diz sobre um evento ocupar ou não a hora. */
export const TRANSPARENCIAS_EXTERNAS = ["opaque", "transparent"] as const;
export type TransparenciaExterna = (typeof TRANSPARENCIAS_EXTERNAS)[number];

/** O estado de um evento na agenda de fora. */
export const SITUACOES_EXTERNAS = ["confirmed", "tentative", "cancelled"] as const;
export type SituacaoExterna = (typeof SITUACOES_EXTERNAS)[number];

/** O vínculo do agendamento com o negócio, em `crm_lead_links`. */
export const ALVO_DE_VINCULO_DO_AGENDAMENTO = "appointment" as const;
export const VINCULO_DE_AGENDAMENTO = "scheduled" as const;

/** O `entity_kind` do compromisso no `event_log`. */
export const ENTIDADE_DO_AGENDAMENTO = "calendar_appointment" as const;

/** O nome a usar quando o tipo do compromisso não pôde ser lido. */
export const NOME_GENERICO_DO_TIPO = "Appointment" as const;

/** O tipo de atividade que o agendamento emite na timeline do lead. */
export const ATIVIDADES_DA_AGENDA = [
  "appointment_scheduled",
  "appointment_rescheduled",
  "appointment_cancelled",
  "appointment_completed",
  "appointment_no_show",
] as const satisfies readonly ActivityType[];
export type AtividadeDaAgenda = (typeof ATIVIDADES_DA_AGENDA)[number];

/** ⚠️ O `satisfies` ACIMA É A AMARRA — não é decoração de tipo. */

/** A TRILHA de cor da pessoa — o número, não a cor. */
export const TRILHAS_DA_AGENDA = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type TrilhaDaAgenda = (typeof TRILHAS_DA_AGENDA)[number];

/**
 * A trilha de quem ainda não escolheu uma — estável, para a mesma pessoa não
 * trocar de cor entre um carregamento e outro.
 */
export function trilhaPadraoDoMembro(userId: string): TrilhaDaAgenda {
  let soma = 0;
  for (let i = 0; i < userId.length; i += 1) {
    soma = (soma * 31 + userId.charCodeAt(i)) % 1_000_003;
  }
  const trilha = TRILHAS_DA_AGENDA[soma % TRILHAS_DA_AGENDA.length];
  // O índice é sempre válido (módulo do tamanho), mas o TypeScript não sabe
  // disso com `noUncheckedIndexedAccess`.
  return trilha ?? TRILHAS_DA_AGENDA[0];
}

/** As trilhas de uma EQUIPE, sem duas pessoas na mesma cor. */
export function trilhasDaEquipe(userIds: readonly string[]): Map<string, TrilhaDaAgenda> {
  const resultado = new Map<string, TrilhaDaAgenda>();
  const ocupadas = new Set<TrilhaDaAgenda>();
  // Ordem estável e independente de como a lista chegou.
  for (const id of [...userIds].sort()) {
    if (resultado.has(id)) continue;
    const inicio = TRILHAS_DA_AGENDA.indexOf(trilhaPadraoDoMembro(id));
    let escolhida = trilhaPadraoDoMembro(id);
    for (let passo = 0; passo < TRILHAS_DA_AGENDA.length; passo += 1) {
      const candidata = TRILHAS_DA_AGENDA[(inicio + passo) % TRILHAS_DA_AGENDA.length];
      if (candidata !== undefined && !ocupadas.has(candidata)) {
        escolhida = candidata;
        break;
      }
    }
    ocupadas.add(escolhida);
    resultado.set(id, escolhida);
  }
  return resultado;
}
