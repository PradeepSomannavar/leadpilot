

import { storageBase, publicLogoUrl } from "./logo";


export function iconLetter(name: string): string | null {
  for (const character of name.trim()) {
    if (/\p{L}|\p{N}/u.test(character)) return character.toUpperCase();
  }
  return null;
}


export const DRAWN_ICON = "/icon";


export function tabIcon(
  faviconPath: string | null | undefined,
  base: string = storageBase(),
): string {
  const path = (faviconPath ?? "").trim();
  if (path.length === 0 || base.length === 0) return DRAWN_ICON;
  return publicLogoUrl(path, base);
}


export function iconSuffix(faviconPath: string | null | undefined): string {
  return faviconPath ? `?v=${encodeURIComponent(faviconPath)}` : "";
}
