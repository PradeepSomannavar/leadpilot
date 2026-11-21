/** "NÃO TEM POR ONDE ATENDER" — o erro do `fn_service_begin`, reconhecido num lugar só. */

/** O nome do erro de negócio levantado por `fn_service_begin` quando não há canal. */
export const ERRO_SEM_CANAL = "service_channel_not_found";

/**
 * A mensagem de um erro do PostgREST — que NÃO é um `Error` (`instanceof` falha).
 * O último degrau é `String(erro)`, e não `""`:
 */
export function mensagemDoErro(erro: unknown): string {
  if (erro instanceof Error) return erro.message;
  if (erro && typeof erro === "object") {
    const { message } = erro as { message?: unknown };
    if (typeof message === "string" && message.length > 0) return message;
  }
  return String(erro);
}

/** A recusa é "esta instalação não tem número conectado"? */
export function ehSemCanalDeAtendimento(erro: unknown): boolean {
  return mensagemDoErro(erro) === ERRO_SEM_CANAL;
}
