/**
 * O anonimizador de dado pessoal da conversa que vai para o RAG (S-06.07) —
 * agora dirigido pelo PERFIL DO PAÍS da organização (issue #1033).
 */

import { perfilDoPais, type PadraoDePiiDoPais, type PerfilDoPais } from "@/lib/legal/perfil-do-pais";

import { FIRST_NAMES_PT_BR } from "./pt-br-first-names";

/**
 * Os padrões que não são de país nenhum: e-mail e telefone existem em qualquer
 * idioma e não dependem de lei local.
 */
const PADROES_UNIVERSAIS: readonly PadraoDePiiDoPais[] = [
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

/** A lista efetiva de padrões: os do país primeiro, os universais depois. */
export function padroesDePii(perfis?: readonly PerfilDoPais[]): PadraoDePiiDoPais[] {
  const lista = perfis && perfis.length > 0 ? perfis : [perfilDoPais(null)];
  const vistos = new Set<string>();
  const saida: PadraoDePiiDoPais[] = [];
  for (const padrao of [...lista.flatMap((p) => p.padroesDePii), ...PADROES_UNIVERSAIS]) {
    if (vistos.has(padrao.tipo)) continue;
    vistos.add(padrao.tipo);
    saida.push(padrao);
  }
  return saida;
}

/**
 * A máscara da INGESTÃO para o RAG: os padrões do país da organização e, por
 * baixo, os do Brasil.
 */
export function padroesDaIngestao(perfil: PerfilDoPais): PadraoDePiiDoPais[] {
  return padroesDePii([perfil, perfilDoPais(null)]);
}

/**
 * Build fresh regex instances per call. The `g` flag carries `lastIndex`
 * across `.test()` calls and would silently corrupt the leak guard.
 */
export function buildPiiPatterns(
  padroes: readonly PadraoDePiiDoPais[] = padroesDePii(),
): Record<string, RegExp> {
  const mapa: Record<string, RegExp> = {};
  for (const padrao of padroes) mapa[padrao.tipo] = new RegExp(padrao.fonte, "g");
  return mapa;
}

/** Os padrões brasileiros, como antes: quem os lê não precisa saber do perfil. */
export const PII_PATTERNS = buildPiiPatterns();

export interface AnonymizeHit {
  /**
   * O tipo do dado, pelo perfil do país: `cpf`, `cep`, `email`, `phone` — e o
   * que o país declarar (`bi`, `nif`, …).
   */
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
  padroes: readonly PadraoDePiiDoPais[] = padroesDePii(),
): AnonymizeResult {
  const hits: AnonymizeHit[] = [];
  let out = text;

  for (const padrao of padroes) {
    out = out.replace(new RegExp(padrao.fonte, "g"), (match) => {
      hits.push({ type: padrao.tipo, original: match, replacement: padrao.marcador });
      return padrao.marcador;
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
  padroes: readonly PadraoDePiiDoPais[] = padroesDePii(),
): string | null {
  const patterns = buildPiiPatterns(padroes);
  for (const [type, pattern] of Object.entries(patterns)) {
    if (pattern.test(text)) return type;
  }
  return null;
}
