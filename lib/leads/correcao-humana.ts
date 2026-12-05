


export interface RecordedMove {

  actorKind: string | null;
  fromStageId: string | null;
  toStageId: string | null;
  performedAt: string;
  agentId?: string | null;
}

export type CorrectionType = "devolucao" | "redirecionamento";

export type CorrectionVerdict =
  | { ehCorrecao: false; motivo: "sem_movimento_anterior" | "anterior_nao_foi_a_ia" | "mesmo_destino" }
  | {
      ehCorrecao: true;
      tipo: CorrectionType;

      etapaDaIa: string;

      etapaDoHumano: string;
      agentId: string | null;
    };


export function isAiMoveCorrection(entry: {

  anteriores: readonly RecordedMove[];

  paraEtapa: string;

  deEtapa: string;
}): CorrectionVerdict {
  const last = entry.anteriores[0];
  if (!last) return { ehCorrecao: false, motivo: "sem_movimento_anterior" };



  if (last.actorKind !== "ai") return { ehCorrecao: false, motivo: "anterior_nao_foi_a_ia" };


  if (entry.paraEtapa === entry.deEtapa) return { ehCorrecao: false, motivo: "mesmo_destino" };

  const returnedToSource = last.fromStageId !== null && entry.paraEtapa === last.fromStageId;

  return {
    ehCorrecao: true,
    tipo: returnedToSource ? "devolucao" : "redirecionamento",


    etapaDaIa: last.toStageId ?? entry.deEtapa,
    etapaDoHumano: entry.paraEtapa,
    agentId: last.agentId ?? null,
  };
}



export interface RecordedCorrection {
  etapaDaIa: string;
  etapaDaIaNome: string;
  tipo: CorrectionType;
}

export interface CorrectedStage {
  stageId: string;
  nome: string;
  correcoes: number;
  devolucoes: number;
  redirecionamentos: number;
}


export function whereAiMakesMostErrors(corrections: readonly RecordedCorrection[]): CorrectedStage[] {
  const byStage = new Map<string, CorrectedStage>();
  for (const c of corrections) {
    const current = byStage.get(c.etapaDaIa) ?? {
      stageId: c.etapaDaIa,
      nome: c.etapaDaIaNome,
      correcoes: 0,
      devolucoes: 0,
      redirecionamentos: 0,
    };
    current.correcoes += 1;
    if (c.tipo === "devolucao") current.devolucoes += 1;
    else current.redirecionamentos += 1;
    byStage.set(c.etapaDaIa, current);
  }
  return [...byStage.values()].sort(


    (a, b) => b.correcoes - a.correcoes || a.nome.localeCompare(b.nome),
  );
}
