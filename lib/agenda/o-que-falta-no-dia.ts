/** O QUE FALTA NESTE DIA — issue 896, item (b). */
export function mensagemDoDiaSemJanela(publicouHorarios: boolean): string {
  return publicouHorarios
    ? "This day is outside the published schedule (day off or no office hours)."
    : "No schedule published yet — no day opens.";
}

/**
 * A frase antiga, a que não distinguia os casos. Existe aqui só para o teste
 * poder afirmar que ela não voltou a ser dita — não use em tela nenhuma.
 */
export const MENSAGEM_UNICA_QUE_NAO_DISTINGUIA =
  "No published time slots on this day.";
