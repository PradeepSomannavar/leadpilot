

import { baseDoStorage, urlPublicaDoLogo } from "./logo";


export function letraDoIcone(name: string): string | null {
  for (const character of name.trim()) {
    if (/\p{L}|\p{N}/u.test(character)) return character.toUpperCase();
  }
  return null;
}


export const ICONE_DESENHADO = "/icon";


export function iconeDaAba(
  faviconPath: string | null | undefined,
  base: string = baseDoStorage(),
): string {
  const path = (faviconPath ?? "").trim();
  if (path.length === 0 || base.length === 0) return ICONE_DESENHADO;
  return urlPublicaDoLogo(path, base);
}


export function sufixoDoIcone(faviconPath: string | null | undefined): string {
  return faviconPath ? `?v=${encodeURIComponent(faviconPath)}` : "";
}
