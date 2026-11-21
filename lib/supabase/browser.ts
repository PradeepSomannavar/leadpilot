/** Supabase client para Client Components (browser). */

import { createBrowserClient } from "@supabase/ssr";

let _client: ReturnType<typeof createBrowserClient> | null = null;

/** QUEM DIZ AO SOCKET DO REALTIME QUAL É O TOKEN. */
const MARGEM_DE_RENOVACAO_MS = 60_000;

let tokenEmCache: { valor: string; expiraEm: number } | null = null;
let buscaEmVoo: Promise<string | null> | null = null;
let authEpoch = 0;

/** Invalida inclusive respostas em voo de um contexto que acabou. */
export function resetRealtimeAuthentication(): void {
  authEpoch++;
  tokenEmCache = null;
  buscaEmVoo = null;
}

/** Compatibilidade com os testes do cache. */
export const __resetTokenDoRealtime = resetRealtimeAuthentication;

async function tokenDoRealtime(): Promise<string | null> {
  const epoch = authEpoch;
  // Válido e longe de expirar: serve o cache. Sem isto seria uma requisição a
  // cada heartbeat — ~2/min por aba aberta, para um token que vale uma hora.
  if (tokenEmCache && Date.now() < tokenEmCache.expiraEm - MARGEM_DE_RENOVACAO_MS) {
    return tokenEmCache.valor;
  }
  // Coalesce: N canais assinando juntos fazem UMA requisição, não N.
  buscaEmVoo ??= (async () => {
    try {
      const res = await fetch("/api/v1/auth/realtime-token", { credentials: "include" });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        data?: { access_token?: string; expires_at?: number | null };
      };
      if (epoch !== authEpoch) return null;
      const token = body.data?.access_token;
      if (!token) return null;
      // `expires_at` é epoch em SEGUNDOS. Sem ele, trata como já vencido na
      // próxima pergunta: revalidar de graça é melhor que servir token morto.
      const expiraEm = body.data?.expires_at ? body.data.expires_at * 1000 : 0;
      tokenEmCache = { valor: token, expiraEm };
      return token;
    } catch {
      // Ausência interna não autoriza canal: bootstrap recusa e a callback
      // externa lança, para o SDK não rebaixar um token existente a anônimo.
      return null;
    } finally {
      // ⚠️ NUNCA memoizar a promessa além da requisição: uma falha transitória
      // (sessão estabelecendo, cookie em renovação) condenaria o carregamento …
      if (epoch === authEpoch) buscaEmVoo = null;
    }
  })();
  return buscaEmVoo;
}

/** O SDK 2.112.4 inicia connect antes de resolver a callback. O primeiro join
 * precisa deste bootstrap; a MESMA callback continua renovando o token depois. */
export async function prepareRealtimeAuthentication(): Promise<void> {
  const epoch = authEpoch;
  const token = await tokenDoRealtime();
  if (!token || epoch !== authEpoch) throw new Error("Real-time authentication unavailable.");
  await createClient().realtime.setAuth(token);
  if (epoch !== authEpoch) throw new Error("O contexto de tempo real mudou.");
}

export function createClient() {
  // Singleton no browser pra reaproveitar canais Realtime e auth state.
  if (_client) return _client;

  // Self-host (imagem genérica): valores injetados em runtime pelo
  // <PublicEnvScript/>. Vercel/dev:
  const runtime =
    typeof window !== "undefined" ? window.__PUBLIC_ENV__ : undefined;
  const url = runtime?.NEXT_PUBLIC_SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    runtime?.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new Error(
      "[supabase/browser] NEXT_PUBLIC_SUPABASE_URL ou NEXT_PUBLIC_SUPABASE_ANON_KEY ausentes.",
    );
  }

  _client = createBrowserClient(url, key, {
    // D-01.01: cookie name canônico alinhado ao middleware/server.
    cookieOptions: {
      name: "sb-deskcomm-auth",
      sameSite: "strict",
      path: "/",
    },
    realtime: { accessToken: async () => {
      const token = await tokenDoRealtime();
      if (!token) throw new Error("Real-time token unavailable.");
      return token;
    } },
  });
  return _client;
}
