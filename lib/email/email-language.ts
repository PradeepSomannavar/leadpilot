import { parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

export interface LanguageSources {
  destinatario?: string | null;
  organizacao?: string | null;
  instalacao?: string | null;
}

function languageServed(raw: string | null | undefined): Idioma | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value === "") return null;
  return parseAcceptLanguage(value);
}

export function idiomaDoEmail(sources: LanguageSources = {}): Idioma {
  return (
    languageServed(sources.destinatario) ??
    languageServed(sources.organizacao) ??
    languageServed(sources.instalacao) ??
    IDIOMA_PADRAO
  );
}

export function installationLanguage(): Idioma {
  return languageServed(process.env.APP_LOCALE) ?? IDIOMA_PADRAO;
}
