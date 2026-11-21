/** A cor da barra do navegador (`<meta name="theme-color">`) — LIDA da régua. */

import type { Regua, TemaDaRegua } from "./contraste";

/** O formato que `Viewport["themeColor"]` do Next aceita. */
export type CorDaBarra = { readonly media: string; readonly color: string };

/** A chave da superfície de fundo dentro de `TemaDaRegua.base`. */
const TOKEN_DE_FUNDO = "--color-bg";

function corDeFundo(tema: TemaDaRegua): string | undefined {
  return tema.base.find((t) => t.chave === TOKEN_DE_FUNDO)?.hex;
}

/** As duas entradas de `theme-color`, na ordem claro → escuro. */
export function coresDaBarraDoNavegador(regua: Regua): CorDaBarra[] {
  return (
    [
      ["(prefers-color-scheme: light)", corDeFundo(regua.claro)],
      ["(prefers-color-scheme: dark)", corDeFundo(regua.escuro)],
    ] as const
  ).flatMap(([media, color]) => (color ? [{ media, color }] : []));
}
