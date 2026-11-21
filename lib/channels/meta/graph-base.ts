/** O HOST DA GRAPH TEM UM LUGAR SÓ — dentro da fronteira do canal. */
import { isIPv4, isIPv6 } from "node:net";

import { graphVersion } from "@/lib/graph-version";

/** O host real. A instalação que não aponta a variável fala com a Meta. */
export const HOST_PADRAO_DA_GRAPH = "https://graph.facebook.com";

/** A variável que aponta a base para outro lugar (prova em tela, homólogo). */
const CHAVE = "META_GRAPH_BASE_URL";

/**
 * A base da Graph API **desta instalação**, já com a versão dentro: o que os
 * onze pontos antigos montavam na mão, um por um.
 */
export function graphBaseUrl(versao?: string): string {
  return `${graphHost()}/${versao ?? graphVersion()}`;
}

/**
 * Só o host, sem a versão. Para quem precisa do host cru (o `montarUrl` do eixo de
 * anúncio monta a URL com `new URL`, que não quer caminho).
 */
export function graphHost(): string {
  const daVariavel = process.env[CHAVE]?.trim();
  if (!daVariavel) return HOST_PADRAO_DA_GRAPH;
  return hostAceito(daVariavel) ?? recusa(daVariavel);
}

/** O que a variável aponta, ou `null` quando não é uma base aceitável. */
export function hostAceito(valor: string | undefined): string | null {
  const trimmed = valor?.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  // `new URL` aceita `ftp:` e `file:` — e um destino de chamada que aceitasse
  // isso é pior do que não ter override. Só web.
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  // Regra 4: em produção o `http` só passa para destino que não sai da máquina.
  if (url.protocol === "http:" && !httpAceito(url.hostname)) return null;
  // Consulta e fragmento não fazem parte de uma base: `?x=1` colado no env
  // seria Transportada para o meio do caminho de cada requisição.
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

/** O host aponta para dentro da máquina? É o que a regra 4 consulta. */
function hostInterno(hostname: string): boolean {
  const semRaiz = hostname.replace(/\.$/, "").toLowerCase();
  const literal = semRaiz.startsWith("[") && semRaiz.endsWith("]") ? semRaiz.slice(1, -1) : semRaiz;
  if (isIPv4(literal)) return ipv4Interno(literal);
  if (isIPv6(literal)) return ipv6Interno(literal);
  if (semRaiz === "localhost" || semRaiz.endsWith(".localhost")) return true;
  return !semRaiz.includes(".");
}

/** Recusa ABERTA, ação fechada: o host real e um aviso que diz o que chegou. */
function recusa(valor: string): string {
  console.warn(
    `[canal.meta] ${CHAVE} recusado (${JSON.stringify(valor)}): use uma base absoluta ` +
      `http:// ou https://. Falando com o host real desta vez.`,
  );
  return HOST_PADRAO_DA_GRAPH;
}
