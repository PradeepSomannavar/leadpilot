/** O IDIOMA DO E-MAIL DO SISTEMA — uma resposta só, para todos os moldes. */
import { parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

/** As três fontes, da mais específica para a mais geral. Todas opcionais. */
export interface FontesDoIdioma {
  /** `user_metadata.locale` de quem RECEBE. */
  destinatario?: string | null;
  /** `organizations.locale` da organização dona do envio. */
  organizacao?: string | null;
  /** `APP_LOCALE`, o idioma escolhido no instalador. */
  instalacao?: string | null;
}

/**
 * Um valor solto vira um idioma que o produto serve — ou `null`, e aí a fila
 * continua.
 */
function idiomaServido(bruto: string | null | undefined): Idioma | null {
  if (typeof bruto !== "string") return null;
  const valor = bruto.trim();
  if (valor === "") return null;
  return parseAcceptLanguage(valor);
}

/** O idioma do e-mail, pela precedência do #4302. */
export function idiomaDoEmail(fontes: FontesDoIdioma = {}): Idioma {
  return (
    idiomaServido(fontes.destinatario) ??
    idiomaServido(fontes.organizacao) ??
    idiomaServido(fontes.instalacao) ??
    IDIOMA_PADRAO
  );
}

/** O `APP_LOCALE` da instalação, já normalizado. */
export function idiomaDaInstalacao(): Idioma {
  return idiomaServido(process.env.APP_LOCALE) ?? IDIOMA_PADRAO;
}
