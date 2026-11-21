/** Vocabulário da Agenda — em pt-br, como o resto do produto. */

/** As três visões da grade. A semana é o padrão de quem atende. */
export type VisaoDaAgenda = "dia" | "semana" | "mes" | "quadro";

/** Índice da trilha de cor, 1..8 — casa com `--agenda-pessoa-N` no globals.css. */
export type TrilhaDeCor = TrilhaDaAgenda;

export type Pessoa = {
  id: string;
  nome: string;
  /** Atribuída na entrada da pessoa na organização, não sorteada a cada render. */
  trilha: TrilhaDeCor;
};

/** O VOCABULÁRIO DE BANCO NÃO MORA AQUI — é importado. */
export type { OrigemDoAgendamento, SituacaoDoAgendamento } from "@/lib/agenda/tipos";

import type { OrigemDoAgendamento, SituacaoDoAgendamento, TrilhaDaAgenda } from "@/lib/agenda/tipos";

export type Agendamento = {
  revision?:number;
  id: string;
  titulo: string;
  /** Quem vai ser atendido. Ausente em ocupação vinda do Google. */
  quemSeraAtendido?: string;
  /** Quem atende — é dele a cor do bloco. */
  responsavelId: string;
  /** Pessoas da equipe convidadas: o compromisso também é da agenda delas (#4006). */
  convidadosDaEquipe?: string[];
  /** ISO-8601. */
  comeca: string;
  termina: string;
  tipo?: string;
  /** `calendar_event_types.id` — remarcar segue o tipo DO compromisso. Ausente no Google. */
  tipoId?: string | null;
  local?: string;
  origem: OrigemDoAgendamento;
  situacao: SituacaoDoAgendamento;
};

/** Um horário oferecido pelo painel de marcação. */
export type HorarioLivre = {
  /** ISO-8601 do início. */
  instante: string;
  /** Rótulo já formatado no fuso de apresentação (ex.: "09:30"). */
  rotulo: string;
};
