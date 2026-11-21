/** O laço de retorno do agendamento — invariante 7 do Sistema Vivo. */
import type { AtividadeDaAgenda } from "./tipos";

/** O que o compromisso era antes; `null` quando ele está nascendo. */
export type SituacaoAnterior = "pending" | "confirmed" | null;

/**
 * Para onde ele foi. `rescheduled` não é situação no banco — é a TRANSIÇÃO de
 * remarcar, que no banco continua `confirmed` com outro horário.
 */
export type Transicao =
  | "pending"
  | "confirmed"
  | "rescheduled"
  | "cancelled"
  | "completed"
  | "no_show";

/**
 * A atividade que a transição emite, ou `null` quando ela não é fato de linha
 * do tempo.
 */
export function atividadeDaTransicao(
  de: SituacaoAnterior,
  para: Transicao,
): AtividadeDaAgenda | null {
  if (de === null) {
    // Nascer pendente ou confirmado é a MESMA notícia para quem lê: foi
    // marcado. A distinção é de operação, não de história.
    return para === "pending" || para === "confirmed" ? "appointment_scheduled" : null;
  }

  switch (para) {
    case "rescheduled":
      return "appointment_rescheduled";
    case "cancelled":
      return "appointment_cancelled";
    case "completed":
      return "appointment_completed";
    case "no_show":
      return "appointment_no_show";
    default:
      // `pending → confirmed` e qualquer transição para o mesmo estado.
      return null;
  }
}

/**
 * O gatilho de automação que a transição emite, ou `null` quando ela não é
 * notícia para uma regra.
 */
export function gatilhoDaTransicao(de: SituacaoAnterior, para: Transicao): string | null {
  if (de === null) {
    return para === "pending" || para === "confirmed" ? "appointment.created" : null;
  }

  switch (para) {
    case "confirmed":
      // Só sobe quando VEIO de pendente: `atualizarAgendamento` só chama com
      // transição quando o status mudou de fato.
      return de === "pending" ? "appointment.confirmed" : null;
    case "rescheduled":
      return "appointment.rescheduled";
    case "cancelled":
      return "appointment.cancelled";
    // O desfecho nasce da TRANSIÇÃO, que só existe quando o status MUDOU de
    // fato.
    case "completed":
      return "appointment.completed";
    case "no_show":
      return "appointment.no_show";
    default:
      return null;
  }
}

/** O compromisso precisa ser empurrado para o Google? */
export function precisaEmpurrarAoGoogle(de: SituacaoAnterior, para: Transicao): boolean {
  if (de === null) return para === "pending" || para === "confirmed";
  return para === "rescheduled" || para === "cancelled";
}

/** O autor do agendamento traduzido para o vocabulário da TIMELINE. */
export function autorParaTimeline(autor: string): "user" | "ai" | "system" | "contact" {
  if (autor === "user" || autor === "ai" || autor === "contact") return autor;
  // `sync` e `system` caem aqui, e qualquer valor novo também: o desfecho
  // seguro é a atividade NASCER como do sistema, nunca ser rejeitada em runtime.
  return "system";
}
