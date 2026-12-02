
import type { Idioma } from "./idiomas";
import en from "./traducoes/en.json";


const CATALOGS: Partial<Record<Idioma, Readonly<Record<string, string>>>> = { en };


export const IDIOMAS_COM_CATALOGO = Object.keys(CATALOGS) as Idioma[];


export function entradaDoCatalogo(language: Idioma, text: string): string | undefined {
  return CATALOGS[language]?.[text];
}
