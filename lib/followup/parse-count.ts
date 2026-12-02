
const WORDS: ReadonlyArray<readonly [RegExp, number]> = [
  [/\bnenhum(a)?\b/, 0],
  [/\bzero\b/, 0],
  [/\buma?\b/, 1],
  [/\bdois\b/, 2],
  [/\bduas\b/, 2],
  [/\btr[eê]s\b/, 3],
  [/\bquatro\b/, 4],
  [/\bcinco\b/, 5],
  [/\bseis\b/, 6],
  [/\bsete\b/, 7],
  [/\boito\b/, 8],
  [/\bnove\b/, 9],
  [/\bdez\b/, 10],
];

export function parseReplyCount(body: string | null | undefined, maxCount: number): number | null {
  if (body == null) return null;
  const text = body.trim().toLowerCase();
  if (text.length === 0) return null;
  const digits = text.match(/\d{1,2}/);
  if (digits) {
    const n = Number.parseInt(digits[0]!, 10);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.min(n, maxCount);
  }
  for (const [rx, n] of WORDS) {
    if (rx.test(text)) return Math.min(n, maxCount);
  }
  return null;
}
