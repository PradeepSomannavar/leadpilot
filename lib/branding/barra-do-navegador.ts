

import type { Regua, TemaDaRegua } from "./contraste";


export type CorDaBarra = { readonly media: string; readonly color: string };


const BACKGROUND_TOKEN = "--color-bg";

function colorOfBackground(theme: TemaDaRegua): string | undefined {
  return theme.base.find((t) => t.chave === BACKGROUND_TOKEN)?.hex;
}


export function coresDaBarraDoNavegador(rule: Regua): CorDaBarra[] {
  return (
    [
      ["(prefers-color-scheme: light)", colorOfBackground(rule.claro)],
      ["(prefers-color-scheme: dark)", colorOfBackground(rule.escuro)],
    ] as const
  ).flatMap(([media, color]) => (color ? [{ media, color }] : []));
}
