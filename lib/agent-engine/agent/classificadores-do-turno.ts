
export interface ClassifierInput {

  jobKind: string | null;

  estagioLigado: boolean;

  temQuemConfirmeOEstagio: boolean;

  manipulacaoLigada: boolean;

  ultimaMensagemDoCliente: string;
}

export function turnClassifiers(e: ClassifierInput): {
  estagio: boolean;
  manipulacao: boolean;
} {
  const messageNew = e.jobKind === null || e.jobKind === 'inbound_turn';
  return {
    estagio: e.estagioLigado && messageNew && e.temQuemConfirmeOEstagio,

    manipulacao: e.manipulacaoLigada && messageNew && e.ultimaMensagemDoCliente.trim() !== '',
  };
}
