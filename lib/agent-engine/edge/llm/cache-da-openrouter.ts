/**
 * O embrulho do `fetch` que põe os pontos de cache dos Claude no corpo do pedido
 * à OpenRouter. Mora fora de providers.ts de propósito:
 */
import type { CacheTtl } from './stable-prefix';

/**
 * O cache de UMA chamada, decidido no seam (`runModelCall`): o TTL do prefixo
 * estável, se há laço de ferramentas (a cauda de 5 min) e a chave da sessão que …
 */
export interface CacheDaChamada {
  ttl: CacheTtl;
  cauda: boolean;
  sessao: string;
}

/**
 * Os pontos de cache dos Claude pela OpenRouter oficial — knob
 * OPENROUTER_PROMPT_CACHE (ligado por padrão; `off` desliga).
 */
export function comCacheDaAnthropicNoOpenRouter(inner: typeof fetch, cache: CacheDaChamada): typeof fetch {
  return (input, init) => {
    const corpo = init?.body;
    let novo: string | undefined;
    if (typeof corpo === 'string') {
      try {
        const json = JSON.parse(corpo) as Record<string, unknown>;
        if (typeof json['model'] === 'string' && /^~?anthropic\//.test(json['model'])) {
          const mensagens = Array.isArray(json['messages']) ? [...(json['messages'] as unknown[])] : [];
          const primeira = mensagens[0] as { role?: unknown; content?: unknown } | undefined;
          if (
            primeira !== undefined &&
            (primeira.role === 'system' || primeira.role === 'developer') &&
            typeof primeira.content === 'string'
          ) {
            mensagens[0] = {
              ...primeira,
              content: [
                { type: 'text', text: primeira.content, cache_control: { type: 'ephemeral', ttl: cache.ttl } },
              ],
            };
          }
          novo = JSON.stringify({
            ...json,
            ...(Array.isArray(json['messages']) ? { messages: mensagens } : {}),
            session_id: cache.sessao,
            ...(cache.cauda ? { cache_control: { type: 'ephemeral' } } : {}),
          });
        }
      } catch {
        // Corpo não-JSON: repassa intacto. Um ajuste de custo nunca pode
        // derrubar a chamada que ele veio baratear.
      }
    }
    return inner(input, novo === undefined ? init : { ...init, body: novo });
  };
}
