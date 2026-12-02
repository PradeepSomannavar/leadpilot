import type { AtividadeDaAgenda } from "./tipos";

export type SituacaoAnterior = "pending" | "confirmed" | null;

export type Transicao =
  | "pending"
  | "confirmed"
  | "rescheduled"
  | "cancelled"
  | "completed"
  | "no_show";

export function atividadeDaTransicao(
  from: SituacaoAnterior,
  to: Transicao,
): AtividadeDaAgenda | null {
  if (from === null) {
    return to === "pending" || to === "confirmed" ? "appointment_scheduled" : null;
  }

  switch (to) {
    case "rescheduled":
      return "appointment_rescheduled";
    case "cancelled":
      return "appointment_cancelled";
    case "completed":
      return "appointment_completed";
    case "no_show":
      return "appointment_no_show";
    default:
      return null;
  }
}

export function gatilhoDaTransicao(from: SituacaoAnterior, to: Transicao): string | null {
  if (from === null) {
    return to === "pending" || to === "confirmed" ? "appointment.created" : null;
  }

  switch (to) {
    case "confirmed":
      return from === "pending" ? "appointment.confirmed" : null;
    case "rescheduled":
      return "appointment.rescheduled";
    case "cancelled":
      return "appointment.cancelled";
    case "completed":
      return "appointment.completed";
    case "no_show":
      return "appointment.no_show";
    default:
      return null;
  }
}

export function precisaEmpurrarAoGoogle(from: SituacaoAnterior, to: Transicao): boolean {
  if (from === null) return to === "pending" || to === "confirmed";
  return to === "rescheduled" || to === "cancelled";
}

export function autorParaTimeline(author: string): "user" | "ai" | "system" | "contact" {
  if (author === "user" || author === "ai" || author === "contact") return author;
  return "system";
}
