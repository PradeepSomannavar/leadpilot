

import type { Scale, ScaleTheme } from "./contraste";


export type BarColor = { readonly media: string; readonly color: string };


const BACKGROUND_TOKEN = "--color-bg";

function colorOfBackground(theme: ScaleTheme): string | undefined {
  return theme.base.find((t) => t.chave === BACKGROUND_TOKEN)?.hex;
}


export function browserBarColors(rule: Scale): BarColor[] {
  return (
    [
      ["(prefers-color-scheme: light)", colorOfBackground(rule.claro)],
      ["(prefers-color-scheme: dark)", colorOfBackground(rule.escuro)],
    ] as const
  ).flatMap(([media, color]) => (color ? [{ media, color }] : []));
}
