/** QUAIS classificadores auxiliares o turno paga — a decisão, fora do turno. */
export interface EntradaDosClassificadores {
  /** `null` = prévia (sem job operacional). */
  jobKind: string | null;
  /** O knob `stageClassifier` montado no boot. */
  estagioLigado: boolean;
  /**
   * O conversador tem `update_lead_state` neste turno. Sem ela (entregue ao
   * Operador), a sugestão mandaria usar uma ferramenta que ele não tem — paga e …
   */
  temQuemConfirmeOEstagio: boolean;
  /** A camada anti-manipulação está ligada para a organização. */
  manipulacaoLigada: boolean;
  /** O que o cliente mandou por último (texto ou o derivado da mídia). */
  ultimaMensagemDoCliente: string;
}

export function classificadoresDoTurno(e: EntradaDosClassificadores): {
  estagio: boolean;
  manipulacao: boolean;
} {
  const mensagemNova = e.jobKind === null || e.jobKind === 'inbound_turn';
  return {
    estagio: e.estagioLigado && mensagemNova && e.temQuemConfirmeOEstagio,
    // Mensagem vazia não tem o que classificar: era uma chamada paga sobre "".
    manipulacao: e.manipulacaoLigada && mensagemNova && e.ultimaMensagemDoCliente.trim() !== '',
  };
}
