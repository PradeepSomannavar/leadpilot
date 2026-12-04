export function mensagemDoDiaSemJanela(publishedHours: boolean): string {
  return publishedHours
    ? "This day is outside the published schedule (day off or no office hours)."
    : "No schedule published yet — no day opens.";
}

export const MENSAGEM_UNICA_QUE_NAO_DISTINGUIA =
  "No published time slots on this day.";
