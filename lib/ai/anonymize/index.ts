

import { perfilDoPais, type PadraoDePiiDoPais, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";

import { FIRST_NAMES_PT_BR } from "./pt-br-first-names";


const UNIVERSAL_DEFAULTS: readonly PadraoDePiiDoPais[] = [
  {
    tipo: "email",
    marcador: "[EMAIL]",
    fonte: "[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}",
    naoCobre: "email broken by a space or with the at sign written out",
  },
  {
    tipo: "phone",
    marcador: "[TELEFONE]",
    fonte: "\\b\\(?\\d{2}\\)?\\s*9?\\d{4,5}-?\\d{4}\\b",
    naoCobre: "number in international format with `+` and country code, and landline with more than 8 digits after the area code",
  },
];


export function padroesDePii(profiles?: readonly PerfilDoPais[]): PadraoDePiiDoPais[] {
  const list = profiles && profiles.length > 0 ? profiles : [perfilDoPais(null)];
  const seenValues = new Set<string>();
  const output: PadraoDePiiDoPais[] = [];
  for (const defaultValue of [...list.flatMap((p) => p.padroesDePii), ...UNIVERSAL_DEFAULTS]) {
    if (seenValues.has(defaultValue.tipo)) continue;
    seenValues.add(defaultValue.tipo);
    output.push(defaultValue);
  }
  return output;
}


export function padroesDaIngestao(profile: PerfilDoPais): PadraoDePiiDoPais[] {
  return padroesDePii([profile, perfilDoPais(null)]);
}

/**
 * Build fresh regex instances per call. The `g` flag carries `lastIndex`
 * across `.test()` calls and would silently corrupt the leak guard.
 */
export function buildPiiPatterns(
  defaults: readonly PadraoDePiiDoPais[] = padroesDePii(),
): Record<string, RegExp> {
  const map: Record<string, RegExp> = {};
  for (const defaultValue of defaults) map[defaultValue.tipo] = new RegExp(defaultValue.fonte, "g");
  return map;
}


export const PII_PATTERNS = buildPiiPatterns();

export interface AnonymizeHit {

  type: string;
  original: string;
  replacement: string;
}

export interface AnonymizeResult {
  anonymized: string;
  hits: AnonymizeHit[];
}

export function anonymize(
  text: string,
  defaults: readonly PadraoDePiiDoPais[] = padroesDePii(),
): AnonymizeResult {
  const hits: AnonymizeHit[] = [];
  let out = text;

  for (const defaultValue of defaults) {
    out = out.replace(new RegExp(defaultValue.fonte, "g"), (match) => {
      hits.push({ type: defaultValue.tipo, original: match, replacement: defaultValue.marcador });
      return defaultValue.marcador;
    });
  }

  // Name pass: tokenize on Unicode letters; replace tokens whose lowercase
  // form is in the curated PT-BR set. (Lista de nomes:
  const nameRe = /\b[\p{L}]+\b/gu;
  out = out.replace(nameRe, (match) => {
    const lower = match.toLowerCase();
    if (FIRST_NAMES_PT_BR.has(lower)) {
      hits.push({ type: "name", original: match, replacement: "[NOME]" });
      return "[NOME]";
    }
    return match;
  });

  return { anonymized: out, hits };
}

/**
 * Final guard: scans `text` with a fresh pattern instance for each PII type
 * and returns the first matching type, or null when clean.
 */
export function detectResidualPii(
  text: string,
  defaults: readonly PadraoDePiiDoPais[] = padroesDePii(),
): string | null {
  const patterns = buildPiiPatterns(defaults);
  for (const [type, pattern] of Object.entries(patterns)) {
    if (pattern.test(text)) return type;
  }
  return null;
}
