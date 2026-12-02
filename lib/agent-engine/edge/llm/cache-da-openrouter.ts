
import type { CacheTtl } from './stable-prefix';


export interface CacheDaChamada {
  ttl: CacheTtl;
  cauda: boolean;
  sessao: string;
}


export function comCacheDaAnthropicNoOpenRouter(inner: typeof fetch, cache: CacheDaChamada): typeof fetch {
  return (input, init) => {
    const body = init?.body;
    let newValue: string | undefined;
    if (typeof body === 'string') {
      try {
        const json = JSON.parse(body) as Record<string, unknown>;
        if (typeof json['model'] === 'string' && /^~?anthropic\//.test(json['model'])) {
          const messages = Array.isArray(json['messages']) ? [...(json['messages'] as unknown[])] : [];
          const first = messages[0] as { role?: unknown; content?: unknown } | undefined;
          if (
            first !== undefined &&
            (first.role === 'system' || first.role === 'developer') &&
            typeof first.content === 'string'
          ) {
            messages[0] = {
              ...first,
              content: [
                { type: 'text', text: first.content, cache_control: { type: 'ephemeral', ttl: cache.ttl } },
              ],
            };
          }
          newValue = JSON.stringify({
            ...json,
            ...(Array.isArray(json['messages']) ? { messages: messages } : {}),
            session_id: cache.sessao,
            ...(cache.cauda ? { cache_control: { type: 'ephemeral' } } : {}),
          });
        }
      } catch {
        // Corpo não-JSON: repassa intacto. Um ajuste de custo nunca pode
        // derrubar a chamada que ele veio baratear.
      }
    }
    return inner(input, newValue === undefined ? init : { ...init, body: newValue });
  };
}
