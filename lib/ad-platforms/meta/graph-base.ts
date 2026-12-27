import { isIPv4, isIPv6 } from "node:net";

import { DEFAULT_GRAPH_VERSION } from "@/lib/graph-version";

export const DEFAULT_ADS_GRAPH_HOST = "https://graph.facebook.com";

const KEY = "META_ADS_GRAPH_BASE_URL";

export function adsGraphBase(): string {
  return `${adsGraphHost()}/${DEFAULT_GRAPH_VERSION}`;
}

export function adsGraphHost(): string {
  const ofVariable = process.env[KEY]?.trim();
  if (!ofVariable) return DEFAULT_ADS_GRAPH_HOST;
  return acceptedHost(ofVariable) ?? refusal(ofVariable);
}

export function acceptedHost(value: string | undefined): string | null {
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
  if (url.protocol === "http:" && !httpAccepted(url.hostname)) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

function httpAccepted(hostname: string): boolean {
  return process.env.NODE_ENV !== "production" || hostInternal(hostname);
}

const RANGES_INTERNAL: ReadonlyArray<readonly [number, number]> = [
  [0x0a000000, 0xff000000],
  [0x7f000000, 0xff000000],
  [0xac100000, 0xfff00000],
  [0xc0a80000, 0xffff0000],
];

function ipv4Internal(ip: string): boolean {
  const target = ip.split(".").reduce((total, octet) => (total << 8) + Number(octet), 0) >>> 0;
  return RANGES_INTERNAL.some(([range, mask]) => ((target & mask) >>> 0) === range);
}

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
  return DEFAULT_ADS_GRAPH_HOST;
}
