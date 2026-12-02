
import { safeNext } from "@/lib/auth/safe-next";
import { pistasParaGuardar } from "@/lib/auth/perfil-da-empresa-nova";


export const CAMINHO_DO_RETORNO_DO_GOOGLE = "/auth/callback";

export interface DestinoDoRetornoDoGoogle {
  next?: string | null;
  convite?: string | null;

  idioma?: string | null;
  fuso?: string | null;
}


export function urlDeRetornoDoGoogle(
  appUrl: string,
  destination: DestinoDoRetornoDoGoogle = {},
): string {
  const url = new URL(CAMINHO_DO_RETORNO_DO_GOOGLE, appUrl);

  const next = safeNext(destination.next, "/app");
  if (next !== "/app") url.searchParams.set("next", next);

  const invitation = destination.convite?.trim();
  if (invitation) url.searchParams.set("convite", invitation);

  const clues = pistasParaGuardar({ idioma: destination.idioma, fuso: destination.fuso });
  if (clues.idioma) url.searchParams.set("idioma", clues.idioma);
  if (clues.fuso) url.searchParams.set("fuso", clues.fuso);

  return url.toString();
}
