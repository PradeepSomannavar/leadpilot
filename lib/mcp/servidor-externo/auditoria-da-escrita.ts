/**
 * O RESUMO dos argumentos de uma escrita remota para a trilha de auditoria
 * (#4445).
 */

/** Teto de cada string resumida. Curto de propósito: identificador cabe, PII não. */
export const LIMITE_DA_STRING = 48;

/** Teto de chaves/itens listados de um objeto ou array. */
const LIMITE_DE_FILHOS = 12;

/** O formato de identificador de sistema: sem espaço, sem acento, sem vírgula. */
const CARA_DE_IDENTIFICADOR = /^[A-Za-z0-9._:@+/-]+$/;

/**
 * Cara de documento/telefone/cartão: começa com dígito e segue só com dígito e
 * separador.
 */
const CARA_DE_NUMERO_PESSOAL = /^\+?[0-9][0-9 .\-()]*$/;

function resumoDoValor(valor: unknown): unknown {
  if (valor === null) return null;
  if (typeof valor === "number" || typeof valor === "boolean") return valor;
  if (typeof valor === "string") {
    if (valor.length > LIMITE_DA_STRING) return { tipo: "texto", caracteres: valor.length };
    if (CARA_DE_NUMERO_PESSOAL.test(valor) && valor.replace(/\D/g, "").length >= 7) {
      // CPF, CNPJ, telefone, cartão, código de barras: forma sim, número não.
      return { tipo: "numero_como_texto", digitos: valor.replace(/\D/g, "").length };
    }
    if (!CARA_DE_IDENTIFICADOR.test(valor)) return { tipo: "texto", caracteres: valor.length };
    return valor;
  }
  if (Array.isArray(valor)) {
    return {
      tipo: "array",
      itens: valor.length,
      ...(valor.length > 0 ? { primeiro: resumoDoValor(valor[0]) } : {}),
    };
  }
  if (typeof valor === "object") {
    const chaves = Object.keys(valor as Record<string, unknown>);
    return {
      tipo: "objeto",
      chaves: chaves.slice(0, LIMITE_DE_FILHOS),
      ...(chaves.length > LIMITE_DE_FILHOS ? { mais_chaves: chaves.length - LIMITE_DE_FILHOS } : {}),
    };
  }
  return { tipo: typeof valor };
}

/** O mapa de argumentos que vai para `metadata.args` numa escrita remota. */
export function resumirArgumentosDaEscrita(
  args: Record<string, unknown>,
): Record<string, unknown> {
  const resumo: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(args)) {
    if (valor === undefined) continue;
    resumo[chave] = resumoDoValor(valor);
  }
  return resumo;
}
