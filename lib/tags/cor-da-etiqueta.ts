import { escolheAFrente } from "@/lib/branding/contraste";
import { ehHexValido, normalizarHex } from "@/lib/branding/rampa";

export const PALETA_DE_ETIQUETAS: readonly string[] = [
  "#ffe629",
  "#ffb224",
  "#cf3716",
  "#00655a",
  "#0091ff",
  "#3e63dd",
  "#ab4aba",
  "#6f6f6f",
];

export const NOME_DO_TOM: Record<string, string> = {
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

export type CoresPorEtiqueta = Readonly<Record<string, string>>;

export function chaveDaEtiqueta(tag: string): string {
  return tag.trim().toLowerCase();
}

export function normalizarCorDeEtiqueta(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "" || !ehHexValido(raw)) return null;
  try {
    const hex = normalizarHex(raw);
    return TONES_REPLACED_ITEMS[hex] ?? hex;
  } catch {
    return null;
  }
}

export function corDeEtiquetaValida(valueLocal: unknown): valueLocal is string {
  return normalizarCorDeEtiqueta(valueLocal) !== null;
}

export function etiquetasComCor(settings: unknown): { tag: string; cor: string }[] {
  const list = (settings as Record<string, unknown> | null | undefined)?.["tags"];
  if (!Array.isArray(list)) return [];

  const entries: { tag: string; cor: string }[] = [];
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const object = entry as Record<string, unknown>;
    if (typeof object["tag"] !== "string") continue;
    const name = object["tag"].trim();
    const color = normalizarCorDeEtiqueta(object["cor"]);
    if (name === "" || color === null) continue;
    entries.push({ tag: name, cor: color });
  }
  return entries;
}

export function coresDoVocabulario(settings: unknown): CoresPorEtiqueta {
  const map: Record<string, string> = {};
  for (const { tag, cor: color } of etiquetasComCor(settings)) {
    map[chaveDaEtiqueta(tag)] = color;
  }
  return map;
}

export function estiloDoChip(color: string | null | undefined): React.CSSProperties | undefined {
  const normalized = normalizarCorDeEtiqueta(color);
  if (normalized === null) return undefined;
  return {
    backgroundColor: normalized,
    borderColor: normalized,
    color: escolheAFrente(normalized),
  };
}
