/**
 * A conexão (e o segredo do HMAC) que um webhook do WAHA precisa — com memória
 * curta no processo.
 */

export const TTL_MS = 30_000;
export const MAX_ENTRIES = 500;

export interface SessionRow {
  id: string;
  organization_id: string;
  waha_session_name: string;
  webhook_secret_encrypted: string | null;
  status: string | null;
  is_warmup_complete: boolean | null;
  warmup_started_at: string | null;
}

export interface SessionWithSecret<T extends SessionRow = SessionRow> {
  session: T;
  /** Segredo decifrado; `null` quando não há credencial ou a decifragem falhou. */
  segredo: string | null;
}

type Result<T extends SessionRow> =
  | { ok: true; valor: SessionWithSecret<T> | null }
  | { ok: false; erro: string };

const memory = new Map<string, { valor: SessionWithSecret; expiraEm: number }>();

/**
 * Devolve a conexão + segredo da chave (`nome:<sessão>` ou `token:<token>`),
 * da memória quando ainda vale, do banco quando não.
 */
export async function webhookSession<T extends SessionRow>(
  key: string,
  load: () => Promise<{ data: T | null; error: { message: string } | null }>,
  decrypt: (encrypted: string | null) => Promise<string | null>,
  nowLocal: number = Date.now(),
): Promise<Result<T>> {
  const stored = memory.get(key);
  if (stored && stored.expiraEm > nowLocal) {
    return { ok: true, valor: stored.valor as SessionWithSecret<T> };
  }
  if (stored) memory.delete(key);

  const { data, error } = await load();
  if (error) return { ok: false, erro: error.message };
  if (!data) return { ok: true, valor: null };

  let secret: string | null;
  try {
    secret = await decrypt(data.webhook_secret_encrypted);
  } catch {
    return { ok: true, valor: { session: data, segredo: null } };
  }
  const valueLocal: SessionWithSecret<T> = { session: data, segredo: secret };
  if (memory.size >= MAX_ENTRIES) {
    const moreOld = memory.keys().next().value;
    if (moreOld !== undefined) memory.delete(moreOld);
  }
  memory.set(key, { valor: valueLocal, expiraEm: nowLocal + TTL_MS });
  return { ok: true, valor: valueLocal };
}

/** Tira a chave da memória — chamado quando o HMAC falha com o segredo guardado. */
export function forgetWebhookSession(keyLocal: string): void {
  memory.delete(keyLocal);
}

export function clearSessionCache(): void {
  memory.clear();
}
