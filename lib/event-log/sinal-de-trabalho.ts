/**
 * O sinal que ACORDA o laço do `event_log` quando trabalho aparece no meio da
 * soneca.
 */

/** Por que a soneca terminou. */
export type MotivoDaSoneca = 'prazo' | 'trabalho' | 'abortado';

/**
 * O sinal. `dormir` NUNCA rejeita: abortar resolve com `'abortado'` — o mesmo
 * contrato do `sleep(..., { signal })` que ele substitui, e o que mantém o …
 */
export interface SinalDeTrabalhoDeEventLog {
  /** Chamado pelo laço no topo de cada volta: o tick paga o corte anterior. */
  inicioDoTick(): void;
  /** Pede um tick agora. Idempotente; nunca acumula. */
  acordar(): void;
  /** Espera até `ms`, até um `acordar()`, ou até o `signal` abortar. */
  dormir(ms: number, signal: AbortSignal): Promise<MotivoDaSoneca>;
}

export function criarSinalDeTrabalho(): SinalDeTrabalhoDeEventLog {
  let pedido = false;
  let cortado = false;
  let dormindo: (() => void) | null = null;

  return {
    inicioDoTick(): void {
      cortado = false;
    },

    acordar(): void {
      // Já há um corte a caminho (ou o pedido já está marcado): este acordar não
      // compra um segundo tick. É a regra "dois acordares = uma soneca cortada".
      if (cortado) return;
      cortado = true;
      if (dormindo !== null) {
        const acorda = dormindo;
        dormindo = null;
        acorda();
        return;
      }
      // Ninguém dormindo (o laço está dentro de um tick, ou nem começou): o
      // pedido fica marcado e a PRÓXIMA soneca sai na hora.
      pedido = true;
    },

    dormir(ms: number, signal: AbortSignal): Promise<MotivoDaSoneca> {
      if (signal.aborted) return Promise.resolve('abortado');
      if (pedido) {
        pedido = false;
        cortado = true;
        return Promise.resolve('trabalho');
      }

      return new Promise<MotivoDaSoneca>((resolve) => {
        // O timer mora num objeto: `terminar` precisa dele e é declarado antes,
        // e um `let` solto aqui só satisfaria o lint com uma atribuição falsa.
        const relogio: { timer?: ReturnType<typeof setTimeout> } = {};
        let encerrada = false;
        const terminar = (motivo: MotivoDaSoneca): void => {
          // Idempotente: o abort e o acordar podem disputar a mesma soneca.
          if (encerrada) return;
          encerrada = true;
          if (relogio.timer !== undefined) clearTimeout(relogio.timer);
          signal.removeEventListener('abort', aoAbortar);
          dormindo = null;
          resolve(motivo);
        };
        // Um `setTimeout(NaN)` dispara no tick seguinte e um valor negativo
        // idem: sem o clamp, uma espera mal calculada viraria laço quente.
        const espera = Number.isFinite(ms) && ms > 0 ? ms : 0;
        const acorda = (): void => terminar('trabalho');
        const aoAbortar = (): void => terminar('abortado');

        relogio.timer = setTimeout(() => {
          cortado = false;
          terminar('prazo');
        }, espera);
        dormindo = acorda;
        // `once` + `removeEventListener` explícito: um laço de dias acumularia
        // um listener por soneca no mesmo AbortSignal — vazamento que só …
        signal.addEventListener('abort', aoAbortar, { once: true });
      });
    },
  };
}

/**
 * O sinal de produção. Um por processo: o `runDrainLoop` do CRM (quem chama
 * `acordar()`) e o `runEventLogDrainLoop` (quem dorme) sobem em …
 */
let sinalDeProducao = criarSinalDeTrabalho();

export function sinalDeTrabalhoDoLacoDeEventLog(): SinalDeTrabalhoDeEventLog {
  return sinalDeProducao;
}

/**
 * O acordar, para quem está do outro módulo. Nunca lança: quem perdeu um
 * `acordar()` paga uma soneca a mais, e isso não é motivo para derrubar um tick …
 */
export function acordarLacoDeEventLog(): void {
  sinalDeProducao.acordar();
}

/** Só para teste: um sinal novo, sem pedido, sem corte e sem soneca em curso. */
export function _reiniciarSinalDeTrabalho(): void {
  sinalDeProducao = criarSinalDeTrabalho();
}
