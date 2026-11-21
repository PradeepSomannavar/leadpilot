/** Screen text resolution. */
import { entradaDoCatalogo } from "./catalogos";
import type { Idioma } from "./idiomas";

export function traduzir(texto: string, idioma: Idioma = "en"): string {
  return entradaDoCatalogo(idioma, texto) ?? texto;
}
