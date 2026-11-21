/** A MENSAGEM LEGÍVEL DE UM ERRO QUE PODE NÃO SER `Error`. */

/** `code` do PostgREST é string; aceitamos número por defesa. */
function comoTexto(valor: unknown): string | null {
  if (typeof valor === "string" && valor.trim() !== "") return valor;
  if (typeof valor === "number") return String(valor);
  return null;
}

function comoCodigo(valor: unknown): string | null {
  // Só texto: o `code` numérico do DOMException (20 abort, 23 timeout) é
  // legado e não diz nada a quem lê.
  return typeof valor === "string" && valor.trim() !== "" ? valor : null;
}

function deObjeto(erro: object): string | null {
  const obj = erro as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
  const partes: string[] = [];
  const texto = comoTexto(obj.message) ?? comoTexto(obj.details) ?? comoTexto(obj.hint);
  if (texto) partes.push(texto);
  const codigo = comoCodigo(obj.code);
  if (codigo) partes.push(`código ${codigo}`);
  if (partes.length > 0) return partes.join(" — ");

  // Nomes dos campos, nunca os valores: um objeto qualquer pode carregar
  // cabeçalho, token ou corpo.
  const campos = Object.keys(erro);
  return campos.length > 0 ? `error with no message (fields: ${campos.join(", ")})` : "error with no message";
}

/** Texto legível de `erro`, com teto opcional (para caber no run). */
export function mensagemDeErro(erro: unknown, limite?: number): string {
  let texto: string;
  if (erro instanceof Error) {
    const codigo = comoCodigo((erro as { code?: unknown }).code);
    texto = codigo ? `${erro.message} — código ${codigo}` : erro.message;
  } else if (erro !== null && typeof erro === "object") {
    texto = deObjeto(erro) ?? "error with no message";
  } else {
    texto = String(erro);
  }
  return limite !== undefined && texto.length > limite ? texto.slice(0, limite) : texto;
}
