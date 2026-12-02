


export const TETO_DA_FRASE_DO_AVISO = 320;


export const CHAVES_DA_FRASE_DO_AVISO = [
  "aviso_de_handoff",
  "aviso_de_passagem",
  "handoff_notice",
] as const;


export function lerFraseDoAvisoConfigurada(config: unknown): string | null {
  if (config === null || typeof config !== "object") return null;
  const raw = config as Record<string, unknown>;
  for (const key of CHAVES_DA_FRASE_DO_AVISO) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const phrase = normalizarFraseDoAviso(value);
    if (phrase !== null) return phrase;
  }
  return null;
}


export function normalizarFraseDoAviso(rawLocal: string): string | null {
  const phraseLocal = rawLocal.replace(/\s+/g, " ").trim();
  if (phraseLocal.length < 3 || phraseLocal.length > TETO_DA_FRASE_DO_AVISO) return null;
  if (!/[\p{L}\p{N}]/u.test(phraseLocal)) return null;
  return phraseLocal;
}
