import type { Idioma } from "./idiomas";

const CATALOGS: Partial<Record<Idioma, Readonly<Record<string, string>>>> = {};

export const LANGUAGES_WITH_CATALOG = Object.keys(CATALOGS) as Idioma[];

export function entradaDoCatalogo(_language: Idioma, _text: string): string | undefined {
  return undefined;
}
