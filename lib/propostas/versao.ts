import type { ProposalRow } from "./tipos";

export type DecisaoDeVersao = { tipo: "patch_no_mesmo" };


export function decidirVersao(current: ProposalRow): DecisaoDeVersao {
  if (current.status === "rascunho") return { tipo: "patch_no_mesmo" };
  throw new Error(`status_nao_editavel: ${current.status}`);
}

export interface DecisaoDeRevisao {
  herdaNumero: number;
  herdaAno: number;
  novaVersao: number;
  substituiId: string;
}


export function decidirRevisao(current: ProposalRow): DecisaoDeRevisao {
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
