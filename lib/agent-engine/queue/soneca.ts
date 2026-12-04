
import { setTimeout as esperar } from 'node:timers/promises';


export type DormirCru = (ms: number, options: { signal?: AbortSignal }) => Promise<unknown>;

export interface OpcoesDaSoneca {

  dormirCru?: DormirCru;

  signal?: AbortSignal;
}

export interface SonecaDaFila {

  acordar: () => void;

  geracao: () => number;

  dormir: (ms: number) => Promise<void>;
}

export function criarSonecaDaFila(options: OpcoesDaSoneca = {}): SonecaDaFila {
  const rawSleep: DormirCru = options.dormirCru ?? ((ms, o) => esperar(ms, undefined, o));
  const { signal } = options;

  let generation = 0;


  let cut: (() => void) | null = null;

  return {
    acordar(): void {
      generation += 1;
      const inProgress = cut;
      cut = null;
      inProgress?.();
    },

    geracao: () => generation,

    async dormir(ms: number): Promise<void> {
      let cutThis!: () => void;
      const woken = new Promise<void>((resolve) => {
        cutThis = resolve;
      });


      cut = cutThis;

      const sleeping = rawSleep(ms, signal === undefined ? {} : { signal });


      sleeping.catch(() => undefined);

      try {
        await Promise.race([sleeping, woken]);
      } finally {


        if (cut === cutThis) cut = null;
      }
    },
  };
}
