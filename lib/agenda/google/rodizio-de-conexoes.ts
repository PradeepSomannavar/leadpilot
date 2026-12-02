
export const LOTE_DE_CONEXOES = 25;

export const BUCKET_DO_RODIZIO_MS = 60_000;

export type JanelaDaRodada = {
  inicio: number;
  fim: number;
};

export function janelaDaRodada(
  total: number | null | undefined,
  now: Date,
  batch: number = LOTE_DE_CONEXOES,
  bucketMs: number = BUCKET_DO_RODIZIO_MS,
): JanelaDaRodada | null {
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(batch) || batch <= 0 || !Number.isFinite(bucketMs) || bucketMs <= 0) return null;
  if (total <= batch) return null;

  const pages = Math.ceil(total / batch);
  const bucket = Math.floor(now.getTime() / bucketMs);
  const page = ((bucket % pages) + pages) % pages;
  const start = page * batch;
  return { inicio: start, fim: Math.min(start + batch - 1, total - 1) };
}
