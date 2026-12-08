
export interface NewDealRequest {

  modo: string | null | undefined;

  criadorId: string;

  donoDaCarteira: string | null;
}

export function rejectDealInAnotherPortfolio(entry: NewDealRequest): boolean {
  if (entry.modo !== "own") return false;
  if (!entry.donoDaCarteira) return false;
  return entry.donoDaCarteira !== entry.criadorId;
}


export const REJECTION_REASON = "This client belongs to another rep's portfolio. A new deal is born with the portfolio owner.";
