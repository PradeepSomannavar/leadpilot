/** O LEITOR DOS CATÁLOGOS — `lib/i18n/traducoes/<codigo>.json` na tela. */
import type { Idioma } from "./idiomas";
import en from "./traducoes/en.json";

// Rede para texto antigo em português: chave em português → frase em inglês.
const CATALOGOS: Partial<Record<Idioma, Readonly<Record<string, string>>>> = { en };

/** Os idiomas cujo texto vem de um catálogo, e não de coluna do dicionário. */
export const IDIOMAS_COM_CATALOGO = Object.keys(CATALOGOS) as Idioma[];

/** A frase no catálogo do idioma, ou `undefined` quando ele não a tem. */
export function entradaDoCatalogo(idioma: Idioma, texto: string): string | undefined {
  return CATALOGOS[idioma]?.[texto];
}
