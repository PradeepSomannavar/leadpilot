/**
 * A aspa simples que faz a planilha mostrar texto como texto, e não avaliar como
 * fórmula, na frente de todo trecho de célula que começa com `=`, `+`, `-`, `@` …
 */
const GATILHO = /^[=+\-@\t\r]/;
const NUMERO = /^[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?[\]}]*$/;

export function neutralizarFormula(texto: string): string {
  return texto
    .split(/(?<=[;,\n\r])/)
    .map((trecho) => (GATILHO.test(trecho) && !NUMERO.test(trecho) ? `'${trecho}` : trecho))
    .join("");
}
