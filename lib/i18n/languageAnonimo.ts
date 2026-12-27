import { headers } from "next/headers";

import { normalizeLanguage, parseAcceptLanguage, type Idioma } from "@/lib/i18n/idiomas";


export async function visitorLanguage(
  localeRaw: string | null | undefined,
): Promise<Idioma> {
  if (localeRaw) return normalizeLanguage(localeRaw);
  const hdrs = await headers();
  return normalizeLanguage(parseAcceptLanguage(hdrs.get("accept-language")));
}
