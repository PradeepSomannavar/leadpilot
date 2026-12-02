/** O HOST DA GRAPH DO EIXO DE ANÚNCIO — um lugar só, dentro da SUA fronteira. */
import { isIPv4, isIPv6 } from "node:net";

import { VERSAO_PADRAO_DA_GRAPH } from "@/lib/graph-version";

/** O host real da Meta para o eixo de anúncio. */
export const HOST_PADRAO_DA_GRAPH_DE_ANUNCIO = "https://graph.facebook.com";

/** A variável deste eixo. Nome próprio, e a razão está no cabeçalho. */
const KEY = "META_ADS_GRAPH_BASE_URL";

/** A base com a versão — `https://graph.facebook.com/v22.0`. */
export function baseDaGraphDeAnuncio(): string {
  return `${hostDaGraphDeAnuncio()}/${VERSAO_PADRAO_DA_GRAPH}`;
}

/** Só o host, para quem monta a URL com `new URL` e não quer caminho dentro. */
export function hostDaGraphDeAnuncio(): string {
  const ofVariable = process.env[KEY]?.trim();
  if (!ofVariable) return HOST_PADRAO_DA_GRAPH_DE_ANUNCIO;
  return hostAceito(ofVariable) ?? refusal(ofVariable);
}

/** O que a variável aponta, ou `null` quando não é base aceitável. */
export function hostAceito(value: string | undefined): string | null {
  const trimmed = value?.trim();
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
  if (url.protocol === "http:" && !httpAccepted(url.hostname)) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * O `http` deste host pode passar? Só em produção a pergunta é restritiva, e a
 * resposta é "sim" apenas para destino que não sai da máquina.
 */
function httpAccepted(hostname: string): boolean {
  return process.env.NODE_ENV !== "production" || hostInternal(hostname);
}

/** Faixas IPv4 que não saem da máquina: as três privadas e o loopback. */
const RANGES_INTERNAL: ReadonlyArray<readonly [number, number]> = [
  [0x0a000000, 0xff000000],
  [0x7f000000, 0xff000000],
  [0xac100000, 0xfff00000],
  [0xc0a80000, 0xffff0000],
];

/** O IPv4 está numa das faixas internas, comparado por máscara. */
function ipv4Internal(ip: string): boolean {
  const target = ip.split(".").reduce((total, octet) => (total << 8) + Number(octet), 0) >>> 0;
  return RANGES_INTERNAL.some(([range, mask]) => ((target & mask) >>> 0) === range);
}

/**
 * O IPv6 é interno? São três formas: loopback e o endereço não especificado, o
 * link-local (`fe80::/10`) e o ULA (`fc00::/7`).
 */
function ipv6Internal(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (/^f[cd]/.test(normalized)) return true;
  const embedded = /^::ffff:(.+)$/.exec(normalized)?.[1];
  if (!embedded) return false;
  if (isIPv4(embedded)) return ipv4Internal(embedded);
  const groups = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(embedded);
  if (!groups) return false;
  const high = parseInt(groups[1]!, 16);
  const lower = parseInt(groups[2]!, 16);
  return ipv4Internal(`${high >> 8}.${high & 255}.${lower >> 8}.${lower & 255}`);
}

/** O host aponta para dentro da máquina? */
function hostInternal(hostname: string): boolean {
  const withoutRoot = hostname.replace(/\.$/, "").toLowerCase();
  const literal = withoutRoot.startsWith("[") && withoutRoot.endsWith("]") ? withoutRoot.slice(1, -1) : withoutRoot;
  if (isIPv4(literal)) return ipv4Internal(literal);
  if (isIPv6(literal)) return ipv6Internal(literal);
  if (withoutRoot === "localhost" || withoutRoot.endsWith(".localhost")) return true;
  return !withoutRoot.includes(".");
}

function refusal(value: string): string {
  console.warn(
    `[ads.meta] ${KEY} recusado (${JSON.stringify(value)}): use uma base absoluta ` +
      `http:// ou https://. Falando com o host real desta vez.`,
  );
  return HOST_PADRAO_DA_GRAPH_DE_ANUNCIO;
}
