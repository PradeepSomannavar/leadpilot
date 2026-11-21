/** Servidor de videochamada (Jitsi Meet, #2440) — resolução em runtime. */

import { randomId } from "@/lib/random-id";

/** Só `http(s)://`. Toda outra origem vira `null` — vira `href`, então um
 * `javascript:` ou um `data:` aqui seria código executando no clique. */
const EH_HTTP = /^https?:\/\/\S+$/i;

/** Valor da env já normalizado: `null` quando a instalação não oferece video. */
export function resolveServidorDeVideo(
  valor: string | undefined | null,
): string | null {
  const url = (valor ?? "").trim().replace(/\/+$/, "");
  if (url.length === 0) return null;
  // O Zod de `lib/env.ts` já recusa fora de http(s) (e desliga a feature em
  // vez de derrubar o boot);
  if (!EH_HTTP.test(url)) return null;
  return url;
}

/** URL do servidor de videochamada para quem estiver rodando. */
export function servidorDeVideo(): string | null {
  if (typeof window !== "undefined") {
    return resolveServidorDeVideo(window.__PUBLIC_ENV__?.JITSI_SERVER_URL);
  }
  return resolveServidorDeVideo(process.env.JITSI_SERVER_URL);
}

/**
 * Nome da sala: `sala-<uuid aleatório>`, gerado NO MOMENTO em que o diálogo
 * abre — nada é gravado.
 */
export function novaSala(): string {
  return `sala-${randomId()}`;
}

/** URL completa da sala, ou `null` quando não há servidor. */
export function urlDaSala(servidor: string | null, sala: string): string | null {
  if (!servidor) return null;
  return `${servidor}/${sala}`;
}
