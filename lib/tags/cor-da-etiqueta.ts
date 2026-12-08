import { chooseForeground } from "@/lib/branding/contraste";
import { isValidHex, normalizeHex } from "@/lib/branding/rampa";

export const TAG_PALETTE: readonly string[] = [
  "#ffe629",
  "#ffb224",
  "#cf3716",
  "#00655a",
  "#0091ff",
  "#3e63dd",
  "#ab4aba",
  "#6f6f6f",
];

export const SHADE_NAME: Record<string, string> = {
  "#ffe629": "Yellow",
  "#ffb224": "Amber",
  "#cf3716": "Red",
  "#00655a": "Teal",
  "#0091ff": "Blue",
  "#3e63dd": "Indigo",
  "#ab4aba": "Purple",
  "#6f6f6f": "Gray",
};

const TONES_REPLACED_ITEMS: Readonly<Record<string, string>> = {
  "#12a594": "#00655a",
  "#e54d2e": "#cf3716",
};

export type ColorsByTag = Readonly<Record<string, string>>;

export function tagKey(tag: string): string {
  return tag.trim().toLowerCase();
}

export function normalizeTagColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "" || !isValidHex(raw)) return null;
  try {
    const hex = normalizeHex(raw);
    return TONES_REPLACED_ITEMS[hex] ?? hex;
  } catch {
    return null;
  }
}

export function isValidTagColor(valueLocal: unknown): valueLocal is string {
  return normalizeTagColor(valueLocal) !== null;
}

export function tagsWithColor(settings: unknown): { tag: string; cor: string }[] {
  const list = (settings as Record<string, unknown> | null | undefined)?.["tags"];
  if (!Array.isArray(list)) return [];

  const entries: { tag: string; cor: string }[] = [];
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const object = entry as Record<string, unknown>;
    if (typeof object["tag"] !== "string") continue;
    const name = object["tag"].trim();
    const color = normalizeTagColor(object["cor"]);
    if (name === "" || color === null) continue;
    entries.push({ tag: name, cor: color });
  }
  return entries;
}

export function vocabularyColors(settings: unknown): ColorsByTag {
  const map: Record<string, string> = {};
  for (const { tag, cor: color } of tagsWithColor(settings)) {
    map[tagKey(tag)] = color;
  }
  return map;
}

export function chipStyle(color: string | null | undefined): React.CSSProperties | undefined {
  const normalized = normalizeTagColor(color);
  if (normalized === null) return undefined;
  return {
    backgroundColor: normalized,
    borderColor: normalized,
    color: chooseForeground(normalized),
  };
}
