/** Extração do id externo da resposta de envio do WAHA (Fase 4A-3 da fusão). */
export function parseWahaMessageId(raw: unknown): string | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as { id?: unknown; key?: { id?: unknown } };
  if (typeof r.id === 'string') return r.id;
  if (typeof r.id === 'object' && r.id !== null) {
    const serialized = (r.id as { _serialized?: unknown })._serialized;
    if (typeof serialized === 'string') return serialized;
    const innerId = (r.id as { id?: unknown }).id;
    if (typeof innerId === 'string') return innerId;
  }
  if (typeof r.key === 'object' && r.key !== null && typeof r.key.id === 'string') return r.key.id;
  return null;
}

/** Normaliza um id de mensagem WAHA para a "cauda" serializada (bare id). */
export function bareWaMessageId(id: string): string {
  const cut = id.lastIndexOf('_');
  return cut === -1 ? id : id.slice(cut + 1);
}

/**
 * A forma em que o ENVIO grava `messages.external_id` — a MESMA string que o
 * eco grava, senão o `unique (organization_id, external_id)` nunca recusa a …
 */
export function canonicalWahaExternalId(id: string): string {
  return id.includes('@g.us') ? id : bareWaMessageId(id);
}

/**
 * As formas que o ECO de uma mensagem que nós mandamos pode ter gravado em
 * `messages.external_id` — para achar e apagar a linha que o webhook criou antes …
 */
export function wahaEchoExternalIds(externalId: string, recipient: string): string[] {
  const bare = bareWaMessageId(externalId);
  return [...new Set([externalId, bare, `true_${recipient}_${bare}`])];
}

/** Extrai o chatId do id composto do WAHA (`{fromMe}_{chatId}_{bareId}`). */
export function chatIdFromWaMessageId(id: string): string | null {
  const first = id.indexOf('_');
  const last = id.lastIndexOf('_');
  if (first === -1 || last === first) return null;
  const chat = id.slice(first + 1, last);
  return chat.includes('@') ? chat : null;
}
