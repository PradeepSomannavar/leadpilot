


export const WINDOW_MS = 24 * 60 * 60 * 1000;


export function windowRemainingMs(now: Date, lastInboundAt: Date | null): number {
  if (!lastInboundAt) return 0;
  const elapsed = now.getTime() - lastInboundAt.getTime();


  return Math.max(0, Math.min(WINDOW_MS - elapsed, WINDOW_MS));
}


export function isWindowOpen(now: Date, lastInboundAt: Date | null): boolean {
  return windowRemainingMs(now, lastInboundAt) > 0;
}
