/** A RÉGUA ÚNICA DA RECUSA DE UMA CHAMADA DE FERRAMENTA (#4342 / #4343). */

/** O que a chamada disse quando recusou. */
export interface RecusaDaChamada {
  /**
   * O código legível por máquina, quando a recusa tem um (`sem_destino`,
   * `fora_da_conversa`, `resultado_incerto`).
   */
  codigo: string | null;
  /** O texto devolvido ao modelo. Nunca vazio. */
  mensagem: string;
  /**
   * De qual formato a recusa veio. O ingresso do agente usa isto para manter o
   * rótulo histórico do audit (`contato_da_conversa:`) nas recusas de escopo e …
   */
  origem: "permitido" | "incerto" | "erro" | "error" | "ok";
}

/** Um CÓDIGO, e não uma frase: minúsculas, dígitos e `_`, sem espaço nem ponto. */
const PARECE_CODIGO = /^[a-z][a-z0-9_]{0,60}$/;

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor : null;
}

function codigoDe(valor: unknown): string | null {
  const t = texto(valor);
  return t !== null && PARECE_CODIGO.test(t) ? t : null;
}

/**
 * `null` quando a chamada NÃO recusou. Qualquer outro retorno é recusa — e
 * recusa nunca é efeito:
 */
export function recusaDaChamada(result: unknown): RecusaDaChamada | null {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return null;
  const r = result as Record<string, unknown>;

  // 1. Recusa de escopo devolvida pelo handler (contato do turno, funil).
  if (r.permitido === false) {
    const motivo = texto(r.motivo);
    return {
      codigo: codigoDe(motivo),
      mensagem: texto(r.mensagem) ?? motivo ?? "recusada",
      origem: "permitido",
    };
  }

  // 2. Escrita sem desfecho: não se sabe se gravou. Não é sucesso — e a fala
  // também não pode negar.
  if (r.resultado_incerto === true) {
    return {
      codigo: "resultado_incerto",
      mensagem: texto(r.mensagem) ?? texto(r.error) ?? "resultado_incerto",
      origem: "incerto",
    };
  }

  // 3. `{ erro, mensagem }` — o formato do catálogo MCP.
  const erro = texto(r.erro);
  if (erro !== null) {
    return { codigo: codigoDe(erro), mensagem: texto(r.mensagem) ?? erro, origem: "erro" };
  }

  // 4. `{ error }` — o que a ponte devolve ao modelo.
  const error = r.error;
  const errorTexto = texto(error);
  if (errorTexto !== null) {
    return { codigo: codigoDe(errorTexto), mensagem: errorTexto, origem: "error" };
  }
  if (typeof error === "object" && error !== null) {
    const e = error as { code?: unknown; message?: unknown };
    const mensagem = texto(e.message) ?? texto(e.code);
    if (mensagem !== null) {
      return { codigo: codigoDe(e.code), mensagem, origem: "error" };
    }
  }

  // 5. `{ ok: false }` — a convenção das tools nativas do run.
  if (r.ok === false) {
    const motivo = texto(r.motivo) ?? texto(r.erro) ?? texto(r.error);
    return { codigo: codigoDe(motivo), mensagem: motivo ?? "falhou", origem: "ok" };
  }

  return null;
}

/** O rótulo do `error` no `api_audit_log`, no formato que o painel já lê. */
export function rotuloDaRecusa(recusa: RecusaDaChamada): string {
  const prefixo = recusa.origem === "permitido" ? "contato_da_conversa" : "recusa_da_ferramenta";
  return `${prefixo}:${recusa.codigo ?? recusa.mensagem}`;
}
