import { headers } from "next/headers";

import { normalizarIdioma, parseAcceptLanguage, type Idioma } from "@/lib/i18n/idiomas";


export async function idiomaDoVisitante(
  localeRaw: string | null | undefined,
): Promise<Idioma> {
  if (localeRaw) return normalizarIdioma(localeRaw);
  const hdrs = await headers();
  return normalizarIdioma(parseAcceptLanguage(hdrs.get("accept-language")));
}
