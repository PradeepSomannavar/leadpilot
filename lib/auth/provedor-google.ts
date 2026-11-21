/** O provedor Google está LIGADO nesta instalação? */
import { env } from "@/lib/env";
import { urlDoSupabaseNoServidor } from "@/lib/supabase/url-do-servidor";

/** `ligado`/`desligado` = lido nas settings; `desconhecido` = não deu para ler. */
export type EstadoDoProvedorGoogle = "ligado" | "desligado" | "desconhecido";

/**
 * Prazo da leitura, que acontece DENTRO do clique de login: um GoTrue mudo não
 * pode deixar a pessoa esperando para sempre num botão — melhor cair no …
 */
const PRAZO_MS = 4_000;

export async function estadoDoProvedorGoogle(): Promise<EstadoDoProvedorGoogle> {
  let resposta: Response;
  try {
    // #1082: pelo mesmo resolvedor dos clients — vazia, vale a pública.
    const base = urlDoSupabaseNoServidor(
      env.SUPABASE_SERVER_URL,
      env.NEXT_PUBLIC_SUPABASE_URL,
    ).replace(/\/+$/, "");
    resposta = await fetch(`${base}/auth/v1/settings`, {
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
      cache: "no-store",
      signal: AbortSignal.timeout(PRAZO_MS),
    });
  } catch {
    return "desconhecido";
  }

  if (!resposta.ok) return "desconhecido";

  try {
    const corpo = (await resposta.json()) as { external?: { google?: unknown } } | null;
    const google = corpo?.external?.google;
    // Só um `false` EXPLÍCITO desliga. Ausente (GoTrue que não devolve o
    // campo, resposta que não é a das settings) é `desconhecido` — e não …
    if (typeof google !== "boolean") return "desconhecido";
    return google ? "ligado" : "desligado";
  } catch {
    return "desconhecido";
  }
}
