import type { ToolSet } from 'ai';


export function createSendQueue(): <R>(body: () => Promise<R>) => Promise<R> {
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


export const CUSTOMER_FACING_TOOLS = [
  'send_message',
  'send_template',
  'present_catalog_items',
  'request_human_handoff',
] as const;


export function inWriteOrder<T extends ToolSet>(
  tools: T,
  names: readonly string[] = CUSTOMER_FACING_TOOLS,
): T {
  const inQueue = createSendQueue();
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
