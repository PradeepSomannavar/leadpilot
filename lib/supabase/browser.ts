
import { createBrowserClient } from "@supabase/ssr";

let _client: ReturnType<typeof createBrowserClient> | null = null;

const MARGIN_OF_RENEWAL_MS = 60_000;

let tokenInCache: { valor: string; expiraEm: number } | null = null;
let searchInFlight: Promise<string | null> | null = null;
let authEpoch = 0;

export function resetRealtimeAuthentication(): void {
  authEpoch++;
  tokenInCache = null;
  searchInFlight = null;
}

export const __resetTokenDoRealtime = resetRealtimeAuthentication;

async function tokenDoRealtime(): Promise<string | null> {
  const epoch = authEpoch;
  if (tokenInCache && Date.now() < tokenInCache.expiraEm - MARGIN_OF_RENEWAL_MS) {
    return tokenInCache.valor;
  }
  searchInFlight ??= (async () => {
    try {
      const res = await fetch("/api/v1/auth/realtime-token", { credentials: "include" });
      if (!res.ok) return null;
      const body = (await res.json()) as {
        data?: { access_token?: string; expires_at?: number | null };
      };
      if (epoch !== authEpoch) return null;
      const token = body.data?.access_token;
      if (!token) return null;
      const expiresIn = body.data?.expires_at ? body.data.expires_at * 1000 : 0;
      tokenInCache = { valor: token, expiraEm: expiresIn };
      return token;
    } catch {
      return null;
    } finally {
      if (epoch === authEpoch) searchInFlight = null;
    }
  })();
  return searchInFlight;
}

export async function prepareRealtimeAuthentication(): Promise<void> {
  const epoch = authEpoch;
  const token = await tokenDoRealtime();
  if (!token || epoch !== authEpoch) throw new Error("Real-time authentication unavailable.");
  await createClient().realtime.setAuth(token);
  if (epoch !== authEpoch) throw new Error("O contexto de tempo real mudou.");
}

export function createClient() {
  if (_client) return _client;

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
