import { isValidCnpj } from "@/lib/cobranca/documento";

const MASK = /[.\-/\s]/g;
const POSITIONS = 14;
const SHAPE_NORMALIZED = /^[0-9A-Z]{14}$/;

export const MENSAGEM_DE_CNPJ_INVALIDO =
  "Invalid CNPJ: check the 12 positions (digits or letters) and the 2 check digits.";

export function normalizeCnpj(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const cnpj = String(raw).replace(MASK, "").toUpperCase();
  if (cnpj.length !== POSITIONS) return null;
  return isValidCnpj(cnpj) ? cnpj : null;
}

export function formatCnpj(normalized: string): string {
  const cnpj = normalized.replace(MASK, "").toUpperCase();
  if (!SHAPE_NORMALIZED.test(cnpj)) return normalized;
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
