
export const PASSO_DA_ORDEM = 1000;

export function posicaoEntre(previous: number | null, next: number | null): number | null {
  if (previous === null && next === null) return PASSO_DA_ORDEM;
  if (previous === null) return next! - PASSO_DA_ORDEM;
  if (next === null) return previous + PASSO_DA_ORDEM;
  if (previous >= next) return null;
  const media = (previous + next) / 2;
  if (media <= previous || media >= next) return null;
  return media;
}

export function ordemDaRenumeracao(index: number): number {
  return (index + 1) * PASSO_DA_ORDEM;
}
