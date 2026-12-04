import type { Idioma } from "@/lib/i18n/idiomas";

export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

export function dateFormatter(language: Idioma, timezone: string | null, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(language, { ...options, timeZone: timezone ?? DEFAULT_TIME_ZONE });
  } catch {
    return new Intl.DateTimeFormat(language, { ...options, timeZone: DEFAULT_TIME_ZONE });
  }
}
