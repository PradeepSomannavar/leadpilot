


export interface RecusaDaChamada {

  codigo: string | null;
  /** O texto devolvido ao modelo. Nunca vazio. */
  mensagem: string;

  origem: "permitido" | "incerto" | "erro" | "error" | "ok";
}


const LOOKS_LIKE_CODE = /^[a-z][a-z0-9_]{0,60}$/;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function codeOf(value: unknown): string | null {
  const t = text(value);
  return t !== null && LOOKS_LIKE_CODE.test(t) ? t : null;
}

/**
 * `null` quando a chamada NÃO recusou. Qualquer outro retorno é recusa — e
 * recusa nunca é efeito:
 */
export function recusaDaChamada(result: unknown): RecusaDaChamada | null {
  if (typeof result !== "object" || result === null || Array.isArray(result)) return null;
  const r = result as Record<string, unknown>;


  if (r.permitido === false) {
    const reason = text(r.motivo);
    return {
      codigo: codeOf(reason),
      mensagem: text(r.mensagem) ?? reason ?? "recusada",
      origem: "permitido",
    };
  }



  if (r.resultado_incerto === true) {
    return {
      codigo: "resultado_incerto",
      mensagem: text(r.mensagem) ?? text(r.error) ?? "resultado_incerto",
      origem: "incerto",
    };
  }


  const errorLocal = text(r.erro);
  if (errorLocal !== null) {
    return { codigo: codeOf(errorLocal), mensagem: text(r.mensagem) ?? errorLocal, origem: "erro" };
  }


  const error = r.error;
  const errorText = text(error);
  if (errorText !== null) {
    return { codigo: codeOf(errorText), mensagem: errorText, origem: "error" };
  }
  if (typeof error === "object" && error !== null) {
    const e = error as { code?: unknown; message?: unknown };
    const message = text(e.message) ?? text(e.code);
    if (message !== null) {
      return { codigo: codeOf(e.code), mensagem: message, origem: "error" };
    }
  }


  if (r.ok === false) {
    const reason = text(r.motivo) ?? text(r.erro) ?? text(r.error);
    return { codigo: codeOf(reason), mensagem: reason ?? "falhou", origem: "ok" };
  }

  return null;
}


export function rotuloDaRecusa(refusal: RecusaDaChamada): string {
  const prefix = refusal.origem === "permitido" ? "contato_da_conversa" : "recusa_da_ferramenta";
  return `${prefix}:${refusal.codigo ?? refusal.mensagem}`;
}
