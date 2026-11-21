/** O NEGÓCIO NOVO NASCE COM O DONO DA CARTEIRA — o lado da ROTA (#2591, regra 4). */
export interface PedidoDeNegocioNovo {
  /** `visibility_mode` da organização, lido no cookie — nunca do corpo. */
  modo: string | null | undefined;
  /** Quem está criando (o `authUser.id` da rota). */
  criadorId: string;
  /** `contacts.carteira_user_id`, e SÓ quando o vínculo ainda conta (`carteiraDoContato`). */
  donoDaCarteira: string | null;
}

export function recusaNegocioNaCarteiraDeOutro(entrada: PedidoDeNegocioNovo): boolean {
  if (entrada.modo !== "own") return false;
  if (!entrada.donoDaCarteira) return false;
  return entrada.donoDaCarteira !== entrada.criadorId;
}

/** O motivo, na forma que a rota traduz antes de devolver o 403. */
export const MOTIVO_DA_RECUSA = "This client belongs to another rep's portfolio. A new deal is born with the portfolio owner.";
