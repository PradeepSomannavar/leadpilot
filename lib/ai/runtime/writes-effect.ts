

import { extractSchedulingReceipts, type SchedulingReceipt } from "./appointment-receipts";

export type WriteOutcome = "produziu_efeito" | "falhou" | "incerto";


export type EffectRead = WriteOutcome | "nao_tentada";

export interface WriteEffect {

  registrar(tool: string, outcome: WriteOutcome): void;

  desfechoDe(tool: string): EffectRead;

  produziuEfeito(tool: string): boolean;

  iniciarAgendamento(): number;
  registrarRecibosDeAgendamento(generation: number, result: unknown): void;
  recibosDeAgendamento(): SchedulingReceipt[];
  geracaoDeAgendamento(): number;
}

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
