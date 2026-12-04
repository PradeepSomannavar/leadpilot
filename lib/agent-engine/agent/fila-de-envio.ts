import type { ToolSet } from 'ai';


export function criarFilaDeEnvio(): <R>(body: () => Promise<R>) => Promise<R> {
  let tail: Promise<void> = Promise.resolve();
  return async (bodyLocal) => {

    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await previous;
      return await bodyLocal();
    } finally {
      release();
    }
  };
}


export const FERRAMENTAS_QUE_FALAM_COM_O_CLIENTE = [
  'send_message',
  'send_template',
  'present_catalog_items',
  'request_human_handoff',
] as const;


export function emOrdemDeEscrita<T extends ToolSet>(
  tools: T,
  names: readonly string[] = FERRAMENTAS_QUE_FALAM_COM_O_CLIENTE,
): T {
  const inQueue = criarFilaDeEnvio();
  return Object.fromEntries(
    Object.entries(tools).map(([name, definition]) => {
      const execute = definition.execute;
      if (!names.includes(name) || !execute) return [name, definition];
      return [
        name,
        {
          ...definition,
          execute: (...args: Parameters<typeof execute>) => inQueue(async () => execute(...args)),
        },
      ];
    }),
  ) as T;
}
