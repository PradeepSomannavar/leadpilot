/**
 * Normalização de CNPJ (14 posições, dígito ou letra) e nome (casefold + espaços).
 * Não toca em organizations.cnpj — empresas clientes vivem em `companies`.
 */
import { isValidCnpj } from "@/lib/cobranca/documento";

/** A máscara do CNPJ: ponto, barra, hífen e espaço. Só a FORMA sai daqui. */
const MASCARA = /[.\-/\s]/g;
/** 12 posições (dígito ou letra) + 2 dígitos verificadores. */
const POSICOES = 14;
/** Já em MAIÚSCULA e sem máscara: é a forma que a coluna guarda. */
const FORMA_NORMALIZADA = /^[0-9A-Z]{14}$/;

/**
 * A recusa do cadastro, da edição, da consulta e da importação. Uma constante
 * porque a mesma frase vale nas quatro portas:
 */
export const MENSAGEM_DE_CNPJ_INVALIDO =
  "Invalid CNPJ: check the 12 positions (digits or letters) and the 2 check digits.";

/**
 * Devolve as 14 posições do CNPJ em MAIÚSCULA e sem máscara, ou `null` quando
 * formato/DV são inválidos.
 */
export function normalizeCnpj(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const cnpj = String(raw).replace(MASCARA, "").toUpperCase();
  if (cnpj.length !== POSICOES) return null;
  // `isValidCnpj` já recusa a sequência trivial (000... / 111...), o DV errado
  // e a letra onde o par de verificadores tem de ser numérico.
  return isValidCnpj(cnpj) ? cnpj : null;
}

/** A máscara visual (`12.ABC.345/01DE-35`); devolve o valor recebido se não for CNPJ. */
export function formatCnpj(normalized: string): string {
  const cnpj = normalized.replace(MASCARA, "").toUpperCase();
  if (!FORMA_NORMALIZADA.test(cnpj)) return normalized;
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

export function normalizePersonName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return collapsed.length > 0 ? collapsed : null;
}
