/** A identidade que o PROXY valida — com o cache curto do #3696 (#4326 item 1). */
import {
  comCacheCurto,
  etiquetaDeSessao,
  etiquetaDeUsuario,
  sessaoDosCookies,
} from "@/lib/auth/cache-curto";

/** A margem em que o `@supabase/auth-js` renova a sessão dentro do `getUser()`: */
export const MARGEM_DE_RENOVACAO_DO_AUTH_JS_MS = 90_000;

/** O mínimo que o proxy usa da resposta de `auth.getUser()`. */
export interface RespostaDeIdentidade {
  data: { user: { id: string } | null };
  error: { name?: string; message?: string } | null;
}

/**
 * Valida a identidade da requisição, com o cache curto do #3696 quando há
 * sessão reconhecível — e pelo caminho direto em todo o resto.
 */
export async function validarIdentidade(
  carregar: () => Promise<RespostaDeIdentidade>,
  cookies: { name: string; value: string }[],
): Promise<RespostaDeIdentidade> {
  const sessao = sessaoDosCookies(cookies);
  if (!sessao || sessao.expiraEm === null) return carregar();

  return comCacheCurto<RespostaDeIdentidade>({
    chave: `sessao:${sessao.chave}`,
    etiquetas: [etiquetaDeSessao(sessao.chave)],
    // A identidade também derruba a sessão: `invalidarUsuario` (sair de todos
    // os aparelhos, MFA novo, revogação) alcança as outras sessões da pessoa.
    etiquetasDoValor: (r) => (r.data.user ? [etiquetaDeUsuario(r.data.user.id)] : []),
    ate: sessao.expiraEm - MARGEM_DE_RENOVACAO_DO_AUTH_JS_MS,
    guardar: (r) => !r.error && !!r.data.user,
    carregar,
  });
}
