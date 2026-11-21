/** A DURAÇÃO DO ATENDIMENTO ESCOLHIDA NA MARCAÇÃO — a faixa, num lugar só. */

/** Piso da duração escolhida — o mesmo `check` de `calendar_event_types`. */
export const DURACAO_MINIMA_MIN = 5;

/** Teto da duração escolhida — idem. */
export const DURACAO_MAXIMA_MIN = 1440;

/** O valor é uma duração aceitável? */
export function duracaoEscolhidaValida(valor: unknown): valor is number {
  return (
    typeof valor === "number" &&
    Number.isInteger(valor) &&
    valor >= DURACAO_MINIMA_MIN &&
    valor <= DURACAO_MAXIMA_MIN
  );
}
