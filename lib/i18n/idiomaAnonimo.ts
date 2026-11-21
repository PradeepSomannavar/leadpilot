import { headers } from "next/headers";

import { normalizarIdioma, parseAcceptLanguage, type Idioma } from "@/lib/i18n/idiomas";

/**
 * O idioma de quem ainda não tem sessão (ou cujo perfil não tem `locale`
 * salvo) — as telas públicas (login, signup, convite, legal) ficam fora de …
 */
export async function idiomaDoVisitante(
  localeBruto: string | null | undefined,
): Promise<Idioma> {
  if (localeBruto) return normalizarIdioma(localeBruto);
  const hdrs = await headers();
  return normalizarIdioma(parseAcceptLanguage(hdrs.get("accept-language")));
}
