/** O PREÇO DO MODELO, NA FORMA EM QUE UM LEIGO COMPARA. */
export function formatarDolaresPorMilhao(
  centavos: number | null | undefined,
  idioma: string,
): string | null {
  if (centavos == null || !Number.isFinite(centavos) || centavos < 0) return null;
  return new Intl.NumberFormat(idioma, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(centavos / 100);
}
