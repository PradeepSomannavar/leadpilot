/** "Este `requestId` já apareceu numa linha de log?" — memória curta de processo. */

/** Quantos ids a memória curta guarda antes de descartar o mais antigo. */
const TETO = 500;

const vistos = new Set<string>();

/**
 * Anota que este `requestId` já foi para o log. Chamado pelo `logger` em toda
 * linha que traz um. Id ausente, vazio ou que não seja string é ignorado.
 */
export function registrarRequestIdLogado(ctx?: Record<string, unknown>): void {
  const id = ctx?.requestId;
  if (typeof id !== "string" || id.length === 0) return;

  if (vistos.size >= TETO) {
    const maisAntigo = vistos.values().next().value;
    if (maisAntigo !== undefined) vistos.delete(maisAntigo);
  }
  vistos.add(id);
}

/** `true` quando este id já saiu numa linha de log nesta janela do processo. */
export function requestIdJaLogado(id: string): boolean {
  return vistos.has(id);
}
