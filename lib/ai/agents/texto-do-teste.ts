/**
 * O TEXTO DO TESTE DO AGENTE — a pergunta e a resposta que a aba "Execuções"
 * mostra depois (#4426).
 */

/** O teto da PERGUNTA do teste — o mesmo do schema do POST. */
export const LIMITE_DO_TEXTO_DO_TESTE = 4000;

/** O teto da RESPOSTA do teste — o mesmo do `clip()` que o drawer desenha. */
export const LIMITE_DA_RESPOSTA_DO_TESTE = 8000;

/** A marca de que o texto foi cortado, colada no fim do que ficou. */
const MARCA_DE_CORTE = "… (truncado)";

/** Apara e corta. Devolve `null` para texto vazio. */
export function textoDoTeste(valor: unknown, limite: number): string | null {
  if (typeof valor !== "string") return null;
  const aparado = valor.trim();
  if (aparado === "") return null;
  if (aparado.length <= limite) return aparado;
  // O corte desconta a marca para o resultado não passar do teto:
  return `${aparado.slice(0, limite - MARCA_DE_CORTE.length)}${MARCA_DE_CORTE}`;
}

/** A pergunta do teste, no teto do formulário. */
export function perguntaDoTeste(valor: unknown): string | null {
  return textoDoTeste(valor, LIMITE_DO_TEXTO_DO_TESTE);
}

/** A resposta final do teste, no teto do que a tela desenha. */
export function respostaDoTeste(valor: unknown): string | null {
  return textoDoTeste(valor, LIMITE_DA_RESPOSTA_DO_TESTE);
}
