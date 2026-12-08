
export const ORDER_STEP = 1000;

export function positionBetween(previous: number | null, next: number | null): number | null {
  if (previous === null && next === null) return ORDER_STEP;
  if (previous === null) return next! - ORDER_STEP;
  if (next === null) return previous + ORDER_STEP;
  if (previous >= next) return null;
  const media = (previous + next) / 2;
  if (media <= previous || media >= next) return null;
  return media;
}

export function renumberingOrder(index: number): number {
  return (index + 1) * ORDER_STEP;
}
