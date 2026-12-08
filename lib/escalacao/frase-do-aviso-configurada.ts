


export const NOTICE_PHRASE_CAP = 320;


export const NOTICE_PHRASE_KEYS = [
  "aviso_de_handoff",
  "aviso_de_passagem",
  "handoff_notice",
] as const;


export function readConfiguredNoticePhrase(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const raw = config as Record<string, unknown>;
  for (const key of NOTICE_PHRASE_KEYS) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const phrase = normalizeNoticePhrase(value);
    if (phrase !== null) return phrase;
  }
  return null;
}


export function normalizeNoticePhrase(rawLocal: string): string | null {
  const phraseLocal = rawLocal.replace(/\s+/g, " ").trim();
  if (phraseLocal.length < 3 || phraseLocal.length > NOTICE_PHRASE_CAP) return null;
  if (!/[\p{L}\p{N}]/u.test(phraseLocal)) return null;
  return phraseLocal;
}
