import type { ToolSet } from 'ai';

/** AS MENSAGENS DE UM PASSO SAEM NA ORDEM EM QUE O MODELO AS ESCREVEU. */
export function criarFilaDeEnvio(): <R>(corpo: () => Promise<R>) => Promise<R> {
  let cauda: Promise<void> = Promise.resolve();
  return async (corpo) => {
    // Síncrono até o primeiro `await`: a posição na fila é a ordem de entrada.
    const anterior = cauda;
    let liberar!: () => void;
    cauda = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    try {
      await anterior;
      return await corpo();
    } finally {
      liberar();
    }
  };
}

/** As ferramentas do turno que mandam mensagem ao cliente. */
export const FERRAMENTAS_QUE_FALAM_COM_O_CLIENTE = [
  'send_message',
  'send_template',
  'present_catalog_items',
  'request_human_handoff',
] as const;

/** Põe as ferramentas nomeadas numa fila única; as demais seguem como estão. */
export function emOrdemDeEscrita<T extends ToolSet>(
  tools: T,
  nomes: readonly string[] = FERRAMENTAS_QUE_FALAM_COM_O_CLIENTE,
): T {
  const naFila = criarFilaDeEnvio();
  return Object.fromEntries(
    Object.entries(tools).map(([nome, definicao]) => {
      const execute = definicao.execute;
      if (!nomes.includes(nome) || !execute) return [nome, definicao];
      return [
        nome,
        {
          ...definicao,
          execute: (...args: Parameters<typeof execute>) => naFila(async () => execute(...args)),
        },
      ];
    }),
  ) as T;
}
