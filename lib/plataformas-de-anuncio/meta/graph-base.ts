/** O HOST DA GRAPH DO EIXO DE ANÚNCIO — um lugar só, dentro da SUA fronteira. */
import { isIPv4, isIPv6 } from "node:net";

import { VERSAO_PADRAO_DA_GRAPH } from "@/lib/graph-version";

/** O host real da Meta para o eixo de anúncio. */
export const HOST_PADRAO_DA_GRAPH_DE_ANUNCIO = "https://graph.facebook.com";

/** A variável deste eixo. Nome próprio, e a razão está no cabeçalho. */
const CHAVE = "META_ADS_GRAPH_BASE_URL";

/** A base com a versão — `https://graph.facebook.com/v22.0`. */
export function baseDaGraphDeAnuncio(): string {
  return `${hostDaGraphDeAnuncio()}/${VERSAO_PADRAO_DA_GRAPH}`;
}

/** Só o host, para quem monta a URL com `new URL` e não quer caminho dentro. */
export function hostDaGraphDeAnuncio(): string {
  const daVariavel = process.env[CHAVE]?.trim();
  if (!daVariavel) return HOST_PADRAO_DA_GRAPH_DE_ANUNCIO;
  return hostAceito(daVariavel) ?? recusa(daVariavel);
}

/** O que a variável aponta, ou `null` quando não é base aceitável. */
export function hostAceito(valor: string | undefined): string | null {
  const trimmed = valor?.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  // Em produção o `http` só passa para destino que não sai da máquina.
  if (url.protocol === "http:" && !httpAceito(url.hostname)) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * O `http` deste host pode passar? Só em produção a pergunta é restritiva, e a
 * resposta é "sim" apenas para destino que não sai da máquina.
 */
function httpAceito(hostname: string): boolean {
  return process.env.NODE_ENV !== "production" || hostInterno(hostname);
}

/** Faixas IPv4 que não saem da máquina: as três privadas e o loopback. */
const FAIXAS_INTERNAS: ReadonlyArray<readonly [number, number]> = [
  [0x0a000000, 0xff000000],
  [0x7f000000, 0xff000000],
  [0xac100000, 0xfff00000],
  [0xc0a80000, 0xffff0000],
];

/** O IPv4 está numa das faixas internas, comparado por máscara. */
function ipv4Interno(ip: string): boolean {
  const alvo = ip.split(".").reduce((total, octeto) => (total << 8) + Number(octeto), 0) >>> 0;
  return FAIXAS_INTERNAS.some(([faixa, mascara]) => ((alvo & mascara) >>> 0) === faixa);
}

/**
 * O IPv6 é interno? São três formas: loopback e o endereço não especificado, o
 * link-local (`fe80::/10`) e o ULA (`fc00::/7`).
 */
function ipv6Interno(ip: string): boolean {
  const normalizado = ip.toLowerCase();
  if (normalizado === "::" || normalizado === "::1") return true;
  if (/^fe[89ab]/.test(normalizado)) return true;
  if (/^f[cd]/.test(normalizado)) return true;
  const embutido = /^::ffff:(.+)$/.exec(normalizado)?.[1];
  if (!embutido) return false;
  if (isIPv4(embutido)) return ipv4Interno(embutido);
  const grupos = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(embutido);
  if (!grupos) return false;
  const alto = parseInt(grupos[1]!, 16);
  const baixo = parseInt(grupos[2]!, 16);
  return ipv4Interno(`${alto >> 8}.${alto & 255}.${baixo >> 8}.${baixo & 255}`);
}

/** O host aponta para dentro da máquina? */
function hostInterno(hostname: string): boolean {
  const semRaiz = hostname.replace(/\.$/, "").toLowerCase();
  const literal = semRaiz.startsWith("[") && semRaiz.endsWith("]") ? semRaiz.slice(1, -1) : semRaiz;
  if (isIPv4(literal)) return ipv4Interno(literal);
  if (isIPv6(literal)) return ipv6Interno(literal);
  if (semRaiz === "localhost" || semRaiz.endsWith(".localhost")) return true;
  return !semRaiz.includes(".");
}

function recusa(valor: string): string {
  console.warn(
    `[ads.meta] ${CHAVE} recusado (${JSON.stringify(valor)}): use uma base absoluta ` +
      `http:// ou https://. Falando com o host real desta vez.`,
  );
  return HOST_PADRAO_DA_GRAPH_DE_ANUNCIO;
}
