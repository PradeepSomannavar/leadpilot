

/** O que aconteceu com UMA escrita. Só `produziu_efeito` autoriza a fala a afirmar sucesso. */
import { extractSchedulingReceipts, type SchedulingReceipt } from "./recibos-de-agendamento";

export type WriteOutcome = "produziu_efeito" | "falhou" | "incerto";


export type EffectRead = WriteOutcome | "nao_tentada";

/**
 * O coletor do turno. Uma instância por turno/run — nunca compartilhada entre eles: o efeito
 * é do TURNO (a fala que sai agora), e um coletor de processo juntaria turnos diferentes.
 */
export interface WriteEffect {

  registrar(tool: string, outcome: WriteOutcome): void;

  desfechoDe(tool: string): EffectRead;

  produziuEfeito(tool: string): boolean;

  iniciarAgendamento(): number;
  /** A ponte publica somente o resultado real; uma chamada antiga não repõe o recibo. */
  registrarRecibosDeAgendamento(generation: number, result: unknown): void;
  recibosDeAgendamento(): SchedulingReceipt[];
  geracaoDeAgendamento(): number;
}

/** Coletor vazio — o turno cria um; quem não tem nada a registrar pode usar este. */
export function createWriteEffect(): WriteEffect {
  const outcomes = new Map<string, WriteOutcome>();
  let calendarGeneration = 0;
  let receipts: SchedulingReceipt[] = [];
  return {
    registrar(tool: string, outcome: WriteOutcome): void {


      if (outcomes.get(tool) === "produziu_efeito") return;
      outcomes.set(tool, outcome);
    },
    desfechoDe(tool: string): EffectRead {
      return outcomes.get(tool) ?? "nao_tentada";
    },
    produziuEfeito(tool: string): boolean {
      return outcomes.get(tool) === "produziu_efeito";
    },
    iniciarAgendamento(): number {
      receipts = [];
      return ++calendarGeneration;
    },
    registrarRecibosDeAgendamento(generation: number, result: unknown): void {
      if (generation !== calendarGeneration) return;
      receipts = extractSchedulingReceipts(result);
    },
    recibosDeAgendamento(): SchedulingReceipt[] {
      return receipts.map((r) => ({ ...r }));
    },
    geracaoDeAgendamento(): number {
      return calendarGeneration;
    },
  };
}
