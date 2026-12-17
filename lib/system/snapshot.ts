export const SNAPSHOT_STALE_AFTER_MS = 30 * 60 * 1000;

export function isHostSnapshotStale(
  lastSeenAt: string | null | undefined,
  now: Date,
): boolean {
  const seen = lastSeenAt ? Date.parse(lastSeenAt) : NaN;
  if (Number.isNaN(seen)) return true;
  return now.getTime() - seen > SNAPSHOT_STALE_AFTER_MS;
}
