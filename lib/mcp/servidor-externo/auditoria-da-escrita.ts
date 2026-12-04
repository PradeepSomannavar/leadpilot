

/** Teto de cada string resumida. Curto de propósito: identificador cabe, PII não. */
export const LIMITE_DA_STRING = 48;


const LIMIT_OF_CHILDREN = 12;


const LOOKS_OF_IDENTIFIER = /^[A-Za-z0-9._:@+/-]+$/;

/**
 * Cara de documento/telefone/cartão: começa com dígito e segue só com dígito e
 * separador.
 */
const LOOKS_OF_NUMBER_PERSONAL = /^\+?[0-9][0-9 .\-()]*$/;

function summaryOfValue(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > LIMITE_DA_STRING) return { tipo: "texto", caracteres: value.length };
    if (LOOKS_OF_NUMBER_PERSONAL.test(value) && value.replace(/\D/g, "").length >= 7) {
      // CPF, CNPJ, telefone, cartão, código de barras: forma sim, número não.
      return { tipo: "numero_como_texto", digitos: value.replace(/\D/g, "").length };
    }
    if (!LOOKS_OF_IDENTIFIER.test(value)) return { tipo: "texto", caracteres: value.length };
    return value;
  }
  if (Array.isArray(value)) {
    return {
      tipo: "array",
      itens: value.length,
      ...(value.length > 0 ? { primeiro: summaryOfValue(value[0]) } : {}),
    };
  }
  if (typeof value === "object") {
    const keys = Object.keys(value as Record<string, unknown>);
    return {
      tipo: "objeto",
      chaves: keys.slice(0, LIMIT_OF_CHILDREN),
      ...(keys.length > LIMIT_OF_CHILDREN ? { mais_chaves: keys.length - LIMIT_OF_CHILDREN } : {}),
    };
  }
  return { tipo: typeof value };
}


export function resumirArgumentosDaEscrita(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    summary[key] = summaryOfValue(value);
  }
  return summary;
}
