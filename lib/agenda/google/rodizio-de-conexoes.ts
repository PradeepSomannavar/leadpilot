
export const CONNECTION_BATCH_SIZE = 25;

export const ROTATION_BUCKET_MS = 60_000;

export type RoundWindow = {
  inicio: number;
  fim: number;
};

export function roundWindow(
  total: number | null | undefined,
  now: Date,
  batch: number = CONNECTION_BATCH_SIZE,
  bucketMs: number = ROTATION_BUCKET_MS,
): RoundWindow | null {
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(batch) || batch <= 0 || !Number.isFinite(bucketMs) || bucketMs <= 0) return null;
  if (total <= batch) return null;

  const pages = Math.ceil(total / batch);
  const bucket = Math.floor(now.getTime() / bucketMs);
  const page = ((bucket % pages) + pages) % pages;
  const start = page * batch;
  return { inicio: start, fim: Math.min(start + batch - 1, total - 1) };
}
