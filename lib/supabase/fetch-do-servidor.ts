/** O `global.fetch` dos clients de SERVIDOR (#1082 / PR #1786). */

/** Tira a barra que o `.env` pode trazer: `https://x/` + `storage/…` viraria `//`. */
function semBarraFinal(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

/**
 * Cria o fetch que desvia as requisições do SDK para o endereço interno do
 * servidor.
 */
export function fetchDoServidor(urlInterna: string, urlPublica: string): typeof globalThis.fetch {
  const interna = semBarraFinal(urlInterna);
  const publica = semBarraFinal(urlPublica);

  if (!interna || interna === publica) {
    return (input, init) => globalThis.fetch(input, init);
  }

  const desviar = (alvo: string): string => {
    if (alvo === publica) return interna;
    if (alvo.startsWith(`${publica}/`)) return interna + alvo.slice(publica.length);
    return alvo;
  };

  return (input, init) => {
    if (typeof input === "string") {
      return globalThis.fetch(desviar(input), init);
    }

    if (input instanceof URL) {
      const destino = desviar(input.href);
      return globalThis.fetch(destino === input.href ? input : new URL(destino), init);
    }

    // O SDK do Supabase sempre passa string; o Request está aqui para o
    // `global.fetch` ser honesto, não para um caso de uso do produto.
    const destino = desviar(input.url);
    if (destino === input.url) return globalThis.fetch(input, init);
    return globalThis.fetch(new Request(destino, input as unknown as RequestInit), init);
  };
}
