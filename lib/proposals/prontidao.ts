
export interface ReadinessInput {
  temContato: boolean;
  temEscopo: boolean;
  temPrazo: boolean;
  temPrecoDefinido: boolean;
  temPagamento: boolean;
  temValidade: boolean;
  temConteudoCompleto: boolean;
}

export type ReadinessStatus = "incompleta" | "pronta_para_revisao" | "pronta_para_envio";

export interface ReadinessChecklist {
  cliente: boolean;
  escopo: boolean;
  prazo: boolean;
  investimento: boolean;
  pagamento: boolean;
  validade: boolean;
  conteudo: boolean;
}

export interface Readiness {
  status: ReadinessStatus;
  checklist: ReadinessChecklist;
}

export function calculateReadiness(entry: ReadinessInput): Readiness {
  const checklist: ReadinessChecklist = {
    cliente: entry.temContato,
    escopo: entry.temEscopo,
    prazo: entry.temPrazo,
    investimento: entry.temPrecoDefinido,
    pagamento: entry.temPagamento,
    validade: entry.temValidade,
    conteudo: entry.temConteudoCompleto,
  };

  const basic = checklist.cliente && checklist.escopo;
  const all = Object.values(checklist).every(Boolean);

  const status: ReadinessStatus = !basic ? "incompleta" : all ? "pronta_para_envio" : "pronta_para_revisao";

  return { status, checklist };
}
