


export type MotivoDaSoneca = 'prazo' | 'trabalho' | 'abortado';


export interface SinalDeTrabalhoDeEventLog {

  inicioDoTick(): void;
  /** Pede um tick agora. Idempotente; nunca acumula. */
  acordar(): void;

  dormir(ms: number, signal: AbortSignal): Promise<MotivoDaSoneca>;
}

export function criarSinalDeTrabalho(): SinalDeTrabalhoDeEventLog {
  let request = false;
  let cut = false;
  let sleeping: (() => void) | null = null;

  return {
    inicioDoTick(): void {
      cut = false;
    },

    acordar(): void {


      if (cut) return;
      cut = true;
      if (sleeping !== null) {
        const wakes = sleeping;
        sleeping = null;
        wakes();
        return;
      }


      request = true;
    },

    dormir(ms: number, signal: AbortSignal): Promise<MotivoDaSoneca> {
      if (signal.aborted) return Promise.resolve('abortado');
      if (request) {
        request = false;
        cut = true;
        return Promise.resolve('trabalho');
      }

      return new Promise<MotivoDaSoneca>((resolve) => {


        const clock: { timer?: ReturnType<typeof setTimeout> } = {};
        let closed = false;
        const finish = (reason: MotivoDaSoneca): void => {
          // Idempotente: o abort e o acordar podem disputar a mesma soneca.
          if (closed) return;
          closed = true;
          if (clock.timer !== undefined) clearTimeout(clock.timer);
          signal.removeEventListener('abort', toAbort);
          sleeping = null;
          resolve(reason);
        };


        const wait = Number.isFinite(ms) && ms > 0 ? ms : 0;
        const wakesLocal = (): void => finish('trabalho');
        const toAbort = (): void => finish('abortado');

        clock.timer = setTimeout(() => {
          cut = false;
          finish('prazo');
        }, wait);
        sleeping = wakesLocal;
        // `once` + `removeEventListener` explícito: um laço de dias acumularia
        // um listener por soneca no mesmo AbortSignal — vazamento que só …
        signal.addEventListener('abort', toAbort, { once: true });
      });
    },
  };
}


let signalOfProduction = criarSinalDeTrabalho();

export function sinalDeTrabalhoDoLacoDeEventLog(): SinalDeTrabalhoDeEventLog {
  return signalOfProduction;
}


export function acordarLacoDeEventLog(): void {
  signalOfProduction.acordar();
}


export function _reiniciarSinalDeTrabalho(): void {
  signalOfProduction = criarSinalDeTrabalho();
}
