


export interface MovimentoRegistrado {

  actorKind: string | null;
  fromStageId: string | null;
  toStageId: string | null;
  performedAt: string;
  agentId?: string | null;
}

export type TipoDeCorrecao = "devolucao" | "redirecionamento";

export type VereditoDaCorrecao =
  | { ehCorrecao: false; motivo: "sem_movimento_anterior" | "anterior_nao_foi_a_ia" | "mesmo_destino" }
  | {
      ehCorrecao: true;
      tipo: TipoDeCorrecao;

      etapaDaIa: string;

      etapaDoHumano: string;
      agentId: string | null;
    };


export function ehCorrecaoDeMovimentoDaIa(entry: {

  anteriores: readonly MovimentoRegistrado[];

  paraEtapa: string;

  deEtapa: string;
}): VereditoDaCorrecao {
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



export interface CorrecaoRegistrada {
  etapaDaIa: string;
  etapaDaIaNome: string;
  tipo: TipoDeCorrecao;
}

export interface EtapaCorrigida {
  stageId: string;
  nome: string;
  correcoes: number;
  devolucoes: number;
  redirecionamentos: number;
}


export function ondeAIaMaisErra(corrections: readonly CorrecaoRegistrada[]): EtapaCorrigida[] {
  const byStage = new Map<string, EtapaCorrigida>();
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
