
export const DURACAO_MINIMA_MIN = 5;

export const DURACAO_MAXIMA_MIN = 1440;

export function duracaoEscolhidaValida(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= DURACAO_MINIMA_MIN &&
    value <= DURACAO_MAXIMA_MIN
  );
}
