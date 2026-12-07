
export const TEST_CLOCK_DELAY_MS = 250;

export function dbAnchoredClock(): () => Date {
  return () => new Date(Date.now() - TEST_CLOCK_DELAY_MS);
}
