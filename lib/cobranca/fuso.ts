import type { Idioma } from "@/lib/i18n/idiomas";

export const FUSO_PADRAO = "America/Sao_Paulo";

export function formatadorDeData(language: Idioma, timezone: string | null, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(language, { ...options, timeZone: timezone ?? FUSO_PADRAO });
  } catch {
    return new Intl.DateTimeFormat(language, { ...options, timeZone: FUSO_PADRAO });
  }
}
