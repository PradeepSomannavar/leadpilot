
export const DETALHE_NAO_RECEBE = "numero_nao_recebe_mensagens";
export const PREFIXO_ENVIO_RESTRITO = "envio_restrito_";

export type DefeitoDoNumero =
  | { tipo: "nao_recebe" }
  | { tipo: "envio_restrito"; codigo: string };

export function defeitoDoNumero(detail: string | null | undefined): DefeitoDoNumero | null {
  if (detail === DETALHE_NAO_RECEBE) return { tipo: "nao_recebe" };
  if (detail?.startsWith(PREFIXO_ENVIO_RESTRITO)) {
    const code = detail.slice(PREFIXO_ENVIO_RESTRITO.length);
    return { tipo: "envio_restrito", codigo: /^[0-9a-z_]{1,24}$/.test(code) ? code : "desconhecido" };
  }
  return null;
}
