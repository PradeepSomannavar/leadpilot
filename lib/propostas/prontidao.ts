
export interface EntradaDeProntidao {
  temContato: boolean;
  temEscopo: boolean;
  temPrazo: boolean;
  temPrecoDefinido: boolean;
  temPagamento: boolean;
  temValidade: boolean;
  temConteudoCompleto: boolean;
}

export type StatusDeProntidao = "incompleta" | "pronta_para_revisao" | "pronta_para_envio";

export interface ChecklistDeProntidao {
  cliente: boolean;
  escopo: boolean;
  prazo: boolean;
  investimento: boolean;
  pagamento: boolean;
  validade: boolean;
  conteudo: boolean;
}

export interface Prontidao {
  status: StatusDeProntidao;
  checklist: ChecklistDeProntidao;
}

export function calcularProntidao(entry: EntradaDeProntidao): Prontidao {
  const checklist: ChecklistDeProntidao = {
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

  const status: StatusDeProntidao = !basic ? "incompleta" : all ? "pronta_para_envio" : "pronta_para_revisao";

  return { status, checklist };
}
