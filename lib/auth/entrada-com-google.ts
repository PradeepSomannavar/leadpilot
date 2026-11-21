/**
 * Entrada com Google: para onde o provedor devolve o navegador, e o que precisa
 * atravessar esse pulo.
 */
import { safeNext } from "@/lib/auth/safe-next";
import { pistasParaGuardar } from "@/lib/auth/perfil-da-empresa-nova";

/** Onde o GoTrue devolve o navegador. Tem de estar em PUBLIC_PATHS. */
export const CAMINHO_DO_RETORNO_DO_GOOGLE = "/auth/callback";

export interface DestinoDoRetornoDoGoogle {
  next?: string | null;
  convite?: string | null;
  /**
   * Idioma da tela e fuso do navegador de quem clicou — as pistas com que a
   * empresa NASCE quando a volta é um primeiro acesso …
   */
  idioma?: string | null;
  fuso?: string | null;
}

/**
 * O `redirectTo` que vai no `signInWithOAuth`, absoluto e no domínio público da
 * instalação.
 */
export function urlDeRetornoDoGoogle(
  appUrl: string,
  destino: DestinoDoRetornoDoGoogle = {},
): string {
  const url = new URL(CAMINHO_DO_RETORNO_DO_GOOGLE, appUrl);

  const next = safeNext(destino.next, "/app");
  if (next !== "/app") url.searchParams.set("next", next);

  const convite = destino.convite?.trim();
  if (convite) url.searchParams.set("convite", convite);

  const pistas = pistasParaGuardar({ idioma: destino.idioma, fuso: destino.fuso });
  if (pistas.idioma) url.searchParams.set("idioma", pistas.idioma);
  if (pistas.fuso) url.searchParams.set("fuso", pistas.fuso);

  return url.toString();
}
