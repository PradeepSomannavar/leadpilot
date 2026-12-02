
import { STATUS_DA_CAMPANHA, type StatusDaCampanha } from "./tipos";


const ALLOWED: Record<StatusDaCampanha, readonly StatusDaCampanha[]> = {
  draft: ["preparing", "cancelled"],
  preparing: ["ready", "failed"],

  ready: ["draft", "scheduled", "running", "cancelled"],
  scheduled: ["running", "paused", "cancelled"],
  running: ["paused", "completed", "cancelled", "failed"],
  paused: ["running", "scheduled", "cancelled"],

  completed: [],
  cancelled: [],


  failed: ["draft"],
};

export type ResultadoDaTransicao =
  | { pode: true }
  | { pode: false; motivo: string };


export function ehStatusDaCampanha(value: string): value is StatusDaCampanha {
  return (STATUS_DA_CAMPANHA as readonly string[]).includes(value);
}

export function podeTransitar(from: StatusDaCampanha, to: StatusDaCampanha): ResultadoDaTransicao {
  if (from === to) {


    return { pode: false, motivo: `The campaign is already in "${from}".` };
  }
  if (ALLOWED[from].includes(to)) return { pode: true };
  return { pode: false, motivo: `A campaign in "${from}" can't move to "${to}".` };
}


export function ehEditavel(status: StatusDaCampanha): boolean {
  return status === "draft";
}


export function ehTerminal(status: StatusDaCampanha): boolean {
  return ALLOWED[status].length === 0;
}


export function destinosDe(status: StatusDaCampanha): readonly StatusDaCampanha[] {
  return ALLOWED[status];
}
