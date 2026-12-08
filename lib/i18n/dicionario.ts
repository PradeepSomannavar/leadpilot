/** Screen text resolution. */
import { entradaDoCatalogo } from "./catalogos";
import type { Idioma } from "./idiomas";

export function translate(texto: string, idioma: Idioma = "en"): string {
  return entradaDoCatalogo(idioma, texto) ?? texto;
}
