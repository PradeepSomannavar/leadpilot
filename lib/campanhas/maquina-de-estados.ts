/**
 * A máquina de estados da campanha (Spec 12 §7.3) — pura, e a ÚNICA autoridade
 * sobre o que pode virar o quê.
 */
import { STATUS_DA_CAMPANHA, type StatusDaCampanha } from "./tipos";

/**
 * ⚠️ DIVERGE da tabela da Spec 12 §7.3 em UM ponto, e de propósito: `cancelled`
 * também sai de `draft` e de `ready`.
 */
const PERMITIDO: Record<StatusDaCampanha, readonly StatusDaCampanha[]> = {
  draft: ["preparing", "cancelled"],
  preparing: ["ready", "failed"],
  // Voltar a `draft` é o caminho de editar: invalida o snapshot.
  ready: ["draft", "scheduled", "running", "cancelled"],
  scheduled: ["running", "paused", "cancelled"],
  running: ["paused", "completed", "cancelled", "failed"],
  paused: ["running", "scheduled", "cancelled"],
  // Terminais de verdade: nada sai daqui. Para mandar de novo, duplica-se.
  completed: [],
  cancelled: [],
  // `failed` é falha SISTÊMICA da campanha (snapshot corrompido, configuração
  // que sumiu), não falha de destinatário.
  failed: ["draft"],
};

export type ResultadoDaTransicao =
  | { pode: true }
  | { pode: false; motivo: string };

/** Uma string qualquer é um estado conhecido? (o banco pode ter valor legado) */
export function ehStatusDaCampanha(valor: string): valor is StatusDaCampanha {
  return (STATUS_DA_CAMPANHA as readonly string[]).includes(valor);
}

export function podeTransitar(de: StatusDaCampanha, para: StatusDaCampanha): ResultadoDaTransicao {
  if (de === para) {
    // Repetir a ação não é erro de estado — é clique duplo, e quem chama decide
    // se responde 200 (idempotente) ou 409. A máquina só diz que não é avanço.
    return { pode: false, motivo: `The campaign is already in "${de}".` };
  }
  if (PERMITIDO[de].includes(para)) return { pode: true };
  return { pode: false, motivo: `A campaign in "${de}" can't move to "${para}".` };
}

/** Os estados em que editar conteúdo/audiência é permitido. */
export function ehEditavel(status: StatusDaCampanha): boolean {
  return status === "draft";
}

/** Estados dos quais nenhuma ação tira a campanha. */
export function ehTerminal(status: StatusDaCampanha): boolean {
  return PERMITIDO[status].length === 0;
}

/** Só para teste e para a tela: o que sai de cada estado. */
export function destinosDe(status: StatusDaCampanha): readonly StatusDaCampanha[] {
  return PERMITIDO[status];
}
