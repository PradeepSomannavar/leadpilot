import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { isValidCpf } from "@/lib/legal/perfil-do-pais";

const WEIGHTS_OF_CNPJ = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const SEPARATORS = /[.\-/\s]/g;

function digitOfCnpj(base: string): number {
  const weights = WEIGHTS_OF_CNPJ.slice(WEIGHTS_OF_CNPJ.length - base.length);
  const sum = [...base].reduce((total, c, i) => total + (c.charCodeAt(0) - 48) * (weights[i] ?? 0), 0);
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

export function isValidCnpj(raw: string): boolean {
  const s = raw.replace(SEPARATORS, "").toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(s) || /^(\d)\1{13}$/.test(s)) return false;
  return digitOfCnpj(s.slice(0, 12)) === Number(s[12]) && digitOfCnpj(s.slice(0, 13)) === Number(s[13]);
}

export function documentoDoPagador(rawLocal: string): string | null {
  const s = rawLocal.replace(SEPARATORS, "").toUpperCase();
  if (/^\d{11}$/.test(s)) return isValidCpf(s) ? s : null;
  return isValidCnpj(s) ? s : null;
}

export function exigeDocumento(provider: ProvedorDeCobranca | null, customerAlreadyExists: boolean): boolean {
  return provider === "asaas" && !customerAlreadyExists;
}

export function sugestaoDoCadastro(cnpj: string | null): string | null {
  return cnpj === null ? null : documentoDoPagador(cnpj);
}
