/**
 * A SONECA do laço da fila: dormir até o instante pedido, com dois motivos para
 * sair antes — chegou trabalho (`acordar`) e desligou (`signal`).
 */
import { setTimeout as esperar } from 'node:timers/promises';

/**
 * A dormida crua — a assinatura de `node:timers/promises.setTimeout` (o repo o
 * importa como `sleep`;
 */
export type DormirCru = (ms: number, opcoes: { signal?: AbortSignal }) => Promise<unknown>;

export interface OpcoesDaSoneca {
  /** Como dormir de verdade. Injetável para o teste dirigir o RELÓGIO: */
  dormirCru?: DormirCru;
  /** Desligamento do worker. Abortar REJEITA a soneca em curso. */
  signal?: AbortSignal;
}

export interface SonecaDaFila {
  /** Corta a soneca EM CURSO. Sem ninguém dormindo, só avança a geração. */
  acordar: () => void;
  /**
   * Muda a cada `acordar()`. O laço guarda o valor no topo da volta e compara
   * antes de dormir:
   */
  geracao: () => number;
  /** Dorme `ms`, sai antes no wake, rejeita no abort do desligamento. */
  dormir: (ms: number) => Promise<void>;
}

export function criarSonecaDaFila(opcoes: OpcoesDaSoneca = {}): SonecaDaFila {
  const dormirCru: DormirCru = opcoes.dormirCru ?? ((ms, o) => esperar(ms, undefined, o));
  const { signal } = opcoes;

  let geracao = 0;
  // Quem está dormindo AGORA. `null` = ninguém; nesse caso `acordar()` não tem
  // o que cortar e não inventa um pendente.
  let cortar: (() => void) | null = null;

  return {
    acordar(): void {
      geracao += 1;
      const emCurso = cortar;
      cortar = null;
      emCurso?.();
    },

    geracao: () => geracao,

    async dormir(ms: number): Promise<void> {
      let cortarEsta!: () => void;
      const acordada = new Promise<void>((resolve) => {
        cortarEsta = resolve;
      });
      // Registro síncrono, antes de qualquer `await`: entre a conferência da
      // geração no laço e este ponto não há suspensão, então o wake ou chega …
      cortar = cortarEsta;

      const dormida = dormirCru(ms, signal === undefined ? {} : { signal });
      // O perdedor da corrida precisa de handler: soneca cortada no wake e
      // abortada depois no shutdown é o caminho NORMAL, e a rejeição tardia do …
      dormida.catch(() => undefined);

      try {
        await Promise.race([dormida, acordada]);
      } finally {
        // Devolve o registro só se ainda for desta soneca: um wake que chegou
        // durante ela já zerou, e deixar aqui uma promessa JÁ resolvida cortaria …
        if (cortar === cortarEsta) cortar = null;
      }
    },
  };
}
