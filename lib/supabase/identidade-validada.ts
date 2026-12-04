import {
  withShortCache,
  sessionTag,
  userTag,
  cookieSession,
} from "@/lib/auth/cache-curto";

export const MARGEM_DE_RENOVACAO_DO_AUTH_JS_MS = 90_000;

export interface RespostaDeIdentidade {
  data: { user: { id: string } | null };
  error: { name?: string; message?: string } | null;
}

export async function validarIdentidade(
  load: () => Promise<RespostaDeIdentidade>,
  cookies: { name: string; value: string }[],
): Promise<RespostaDeIdentidade> {
  const session = cookieSession(cookies);
  if (!session || session.expiraEm === null) return load();

  return withShortCache<RespostaDeIdentidade>({
    chave: `sessao:${session.chave}`,
    etiquetas: [sessionTag(session.chave)],
    etiquetasDoValor: (r) => (r.data.user ? [userTag(r.data.user.id)] : []),
    ate: session.expiraEm - MARGEM_DE_RENOVACAO_DO_AUTH_JS_MS,
    guardar: (r) => !r.error && !!r.data.user,
    carregar: load,
  });
}
