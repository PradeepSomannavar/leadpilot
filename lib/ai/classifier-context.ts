
export const CLASSIFIER_CONTEXT_MESSAGES = 4;
export const NEW_ROUTER_CONTEXT_MESSAGES = 8;
export const MAX_CLASSIFIER_CONTEXT_MESSAGES = 16;
export const MAX_CLASSIFIER_CONTEXT_CHARS = 1000;

export interface ClassifierContextMessage {
  direction: 'inbound' | 'outbound';
  body: string;
}


export function contextoDoClassificador(messages: readonly ClassifierContextMessage[], quantity = CLASSIFIER_CONTEXT_MESSAGES) {
  const limit = Math.max(0, Math.min(MAX_CLASSIFIER_CONTEXT_MESSAGES, quantity));
  return limit === 0 ? [] : messages.slice(-limit).map((m) => ({ ...m, body: m.body.slice(0, MAX_CLASSIFIER_CONTEXT_CHARS) }));
}
