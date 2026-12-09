import type { ProposalRow } from "./tipos";

export type VersionDecision = { tipo: "patch_no_mesmo" };


export function decideVersion(current: ProposalRow): VersionDecision {
  if (current.status === "rascunho") return { tipo: "patch_no_mesmo" };
  throw new Error(`status_nao_editavel: ${current.status}`);
}

export interface ReviewDecision {
  herdaNumero: number;
  herdaAno: number;
  novaVersao: number;
  substituiId: string;
}


export function decideReview(current: ProposalRow): ReviewDecision {
  if (current.status !== "enviada") {
    throw new Error(`nao_pode_revisar: ${current.status}`);
  }
  if (current.numero === null || current.ano === null) {
    throw new Error("estado_inconsistente: proposta enviada sem numero/ano");
  }
  return {
    herdaNumero: current.numero,
    herdaAno: current.ano,
    novaVersao: current.versao + 1,
    substituiId: current.id,
  };
}
