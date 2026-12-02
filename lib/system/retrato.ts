export const RETRATO_VELHO_APOS_MS = 30 * 60 * 1000;

export function retratoDoHostVelho(
  lastSeenAt: string | null | undefined,
  now: Date,
): boolean {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(seen)) return true;
  return now.getTime() - seen > RETRATO_VELHO_APOS_MS;
}
