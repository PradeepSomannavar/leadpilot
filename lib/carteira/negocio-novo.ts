
export interface PedidoDeNegocioNovo {

  modo: string | null | undefined;

  criadorId: string;

  donoDaCarteira: string | null;
}

export function recusaNegocioNaCarteiraDeOutro(entry: PedidoDeNegocioNovo): boolean {
  if (entry.modo !== "own") return false;
  if (!entry.donoDaCarteira) return false;
  return entry.donoDaCarteira !== entry.criadorId;
}


export const MOTIVO_DA_RECUSA = "This client belongs to another rep's portfolio. A new deal is born with the portfolio owner.";
