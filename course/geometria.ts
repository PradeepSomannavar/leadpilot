export function boxInScreenshot(
  b: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
) {
  const x = Math.max(0, b.x), y = Math.max(0, b.y);
  const right = Math.min(width, b.x + b.width), lower = Math.min(height, b.y + b.height);
  if (![x, y, right, lower].every(Number.isFinite) || right <= x || lower <= y) {
    throw new Error("alvo fora da foto — ajuste a rolagem ou os destaques do passo");
  }
  return { x, y, w: right - x, h: lower - y };
}
