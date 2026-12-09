
import type { Idioma } from "./idiomas";
import en from "./translations/en.json";


const CATALOGS: Partial<Record<Idioma, Readonly<Record<string, string>>>> = { en };


export const LANGUAGES_WITH_CATALOG = Object.keys(CATALOGS) as Idioma[];


export function entradaDoCatalogo(language: Idioma, text: string): string | undefined {
  return CATALOGS[language]?.[text];
}
