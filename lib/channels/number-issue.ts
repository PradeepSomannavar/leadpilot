
export const CANNOT_RECEIVE_DETAIL = "numero_nao_recebe_mensagens";
export const RESTRICTED_SEND_PREFIX = "envio_restrito_";

export type NumberDefect =
  | { tipo: "nao_recebe" }
  | { tipo: "envio_restrito"; codigo: string };

export function numberDefect(detail: string | null | undefined): NumberDefect | null {
  if (detail === CANNOT_RECEIVE_DETAIL) return { tipo: "nao_recebe" };
  if (detail?.startsWith(RESTRICTED_SEND_PREFIX)) {
    const code = detail.slice(RESTRICTED_SEND_PREFIX.length);
    return { tipo: "envio_restrito", codigo: /^[0-9a-z_]{1,24}$/.test(code) ? code : "desconhecido" };
  }
  return null;
}
