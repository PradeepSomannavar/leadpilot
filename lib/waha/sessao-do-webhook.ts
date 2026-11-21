/**
 * A conexão (e o segredo do HMAC) que um webhook do WAHA precisa — com memória
 * curta no processo.
 */

export const TTL_MS = 30_000;
/** Teto de entradas: uma instalação tem poucas conexões; isto só evita crescer sem fim. */
export const MAX_ENTRADAS = 500;

export interface LinhaDaSessao {
  id: string;
  organization_id: string;
  waha_session_name: string;
  webhook_secret_encrypted: string | null;
  status: string | null;
  is_warmup_complete: boolean | null;
  warmup_started_at: string | null;
}

export interface SessaoComSegredo<T extends LinhaDaSessao = LinhaDaSessao> {
  session: T;
  /** Segredo decifrado; `null` quando não há credencial ou a decifragem falhou. */
  segredo: string | null;
}

type Resultado<T extends LinhaDaSessao> =
  | { ok: true; valor: SessaoComSegredo<T> | null }
  | { ok: false; erro: string };

const memoria = new Map<string, { valor: SessaoComSegredo; expiraEm: number }>();

/**
 * Devolve a conexão + segredo da chave (`nome:<sessão>` ou `token:<token>`),
 * da memória quando ainda vale, do banco quando não.
 */
export async function sessaoDoWebhook<T extends LinhaDaSessao>(
  chave: string,
  carregar: () => Promise<{ data: T | null; error: { message: string } | null }>,
  decifrar: (cifrado: string | null) => Promise<string | null>,
  agora: number = Date.now(),
): Promise<Resultado<T>> {
  const guardada = memoria.get(chave);
  if (guardada && guardada.expiraEm > agora) {
    return { ok: true, valor: guardada.valor as SessaoComSegredo<T> };
  }
  if (guardada) memoria.delete(chave);

  const { data, error } = await carregar();
  if (error) return { ok: false, erro: error.message };
  if (!data) return { ok: true, valor: null };

  let segredo: string | null;
  try {
    segredo = await decifrar(data.webhook_secret_encrypted);
  } catch {
    // Decifragem que falhou (erro do RPC) não vai para a memória: a próxima chamada tenta de novo.
    return { ok: true, valor: { session: data, segredo: null } };
  }
  const valor: SessaoComSegredo<T> = { session: data, segredo };
  if (memoria.size >= MAX_ENTRADAS) {
    const maisAntiga = memoria.keys().next().value;
    if (maisAntiga !== undefined) memoria.delete(maisAntiga);
  }
  memoria.set(chave, { valor, expiraEm: agora + TTL_MS });
  return { ok: true, valor };
}

/** Tira a chave da memória — chamado quando o HMAC falha com o segredo guardado. */
export function esquecerSessaoDoWebhook(chave: string): void {
  memoria.delete(chave);
}

/** Só para teste. */
export function limparMemoriaDeSessoes(): void {
  memoria.clear();
}
