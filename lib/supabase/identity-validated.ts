import {
  withShortCache,
  sessionTag,
  userTag,
  cookieSession,
} from "@/lib/auth/short-lived-cache";

export const AUTH_JS_REFRESH_MARGIN_MS = 90_000;

export interface IdentityResponse {
  data: { user: { id: string } | null };
  error: { name?: string; message?: string } | null;
}

export async function validateIdentity(
  load: () => Promise<IdentityResponse>,
  cookies: { name: string; value: string }[],
): Promise<IdentityResponse> {
  const session = cookieSession(cookies);
  if (!session || session.expiraEm === null) return load();

  return withShortCache<IdentityResponse>({
    chave: `sessao:${session.chave}`,
    etiquetas: [sessionTag(session.chave)],
    etiquetasDoValor: (r) => (r.data.user ? [userTag(r.data.user.id)] : []),
    ate: session.expiraEm - AUTH_JS_REFRESH_MARGIN_MS,
    guardar: (r) => !r.error && !!r.data.user,
    carregar: load,
  });
}
