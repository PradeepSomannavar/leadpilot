import { enUS } from "date-fns/locale";
import type { Locale } from "date-fns";

import { IDIOMA_PADRAO, type Idioma } from "./idiomas";
import { idiomaVisivelPorCodigo } from "./registro";


const LOCALE_OF_DATA: Record<Idioma, Locale> = {
  en: enUS,
};


export function localeDeData(language: Idioma): Locale {
  return LOCALE_OF_DATA[language] ?? LOCALE_OF_DATA[IDIOMA_PADRAO];
}


export function tagDeIdioma(languageLocal: Idioma): string {
  return idiomaVisivelPorCodigo(languageLocal).tagBcp47;
}
