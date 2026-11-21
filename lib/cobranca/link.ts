/**
 * O link de pagamento vem do banco (gravado a partir da resposta do provedor) e
 * vai para um `href`. Só `https:` passa:
 */
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function linkDePagamentoSeguro(link: string | null | undefined): string | null {
  if (!link || !URL.canParse(link)) return null;
  const url = new URL(link);
  if (url.protocol === "https:") return link;
  return url.protocol === "http:" && LOOPBACK.has(url.hostname) ? link : null;
}
