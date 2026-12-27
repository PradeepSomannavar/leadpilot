export function safeNext(next: string | undefined | null, fallback: string): string {
  if (!next) return fallback;

  if (!next.startsWith("/")) return fallback;

  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;


  if (next.includes("\\")) return fallback;

  if (/[\u0000-\u0020\u007f]/.test(next)) return fallback;

  return next;
}
