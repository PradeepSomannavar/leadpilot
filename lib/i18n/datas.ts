import { enUS } from "date-fns/locale";
import type { Locale } from "date-fns";

import { IDIOMA_PADRAO, type Idioma } from "./idiomas";
import { idiomaVisivelPorCodigo } from "./registro";

/** A DATA no idioma de quem está lendo. */
const LOCALE_DE_DATA: Record<Idioma, Locale> = {
  en: enUS,
};

/** O `Locale` do date-fns para quem está lendo. */
export function localeDeData(idioma: Idioma): Locale {
  return LOCALE_DE_DATA[idioma] ?? LOCALE_DE_DATA[IDIOMA_PADRAO];
}

/** A etiqueta BCP-47 para as APIs nativas (`Intl`, `toLocaleString`). */
export function tagDeIdioma(idioma: Idioma): string {
  return idiomaVisivelPorCodigo(idioma).tagBcp47;
}
