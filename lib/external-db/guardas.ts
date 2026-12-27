
import { lookup } from "node:dns/promises";
import { isIP, isIPv4, isIPv6 } from "node:net";

export type BlockedHostReason =
  | "host_invalido"
  | "ip_especial"
  | "dns_falhou"
  | "dns_vazio";

export type HostResult = { ok: true; enderecos: string[] } | { ok: false; motivo: BlockedHostReason };

function ipv4ForInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let total = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    total = total * 256 + n;
  }
  return total;
}


const RANGES_FORBIDDEN: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], // "este host"
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16],
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["198.18.0.0", 15], // benchmark
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservada (inclui 255.255.255.255)
];


function ipv6ForBytes(ip: string): number[] | null {
  const withoutZone = ip.split("%")[0] ?? "";
  const sides = withoutZone.split("::");
  if (sides.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const tokens = side.split(":");
    const bytes: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i] ?? "";
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = token.split(".");
        if (v4.length !== 4) return null;
        for (const partLocal of v4) {
          const n = Number(partLocal);
          if (!Number.isInteger(n) || n < 0 || n > 255) return null;
          bytes.push(n);
        }
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
        const n = Number.parseInt(token, 16);
        bytes.push((n >> 8) & 0xff, n & 0xff);
      }
    }
    return bytes;
  };

  const left = parseSide(sides[0] ?? "");
  const right = parseSide(sides[1] ?? "");
  if (left === null || right === null) return null;

  if (sides.length === 2) {
    const zeros = 16 - left.length - right.length;
    if (zeros < 0) return null;
    return [...left, ...new Array<number>(zeros).fill(0), ...right];
  }
  return left.length === 16 ? left : null;
}


function byte(bytes: ReadonlyArray<number>, i: number): number {
  return bytes[i] ?? 0;
}

function ipv6Forbidden(bytes: ReadonlyArray<number>): boolean {
  if (bytes.length !== 16) return true;
  if (bytes.every((b) => b === 0)) return true; // ::
  if (bytes.slice(0, 15).every((b) => b === 0) && byte(bytes, 15) === 1) return true; // ::1
  if (byte(bytes, 0) === 0xfe && (byte(bytes, 1) & 0xc0) === 0x80) return true; // link-local fe80::/10
  if ((byte(bytes, 0) & 0xfe) === 0xfc) return true; // ULA fc00::/7
  if (byte(bytes, 0) === 0xff) return true; // multicast ff00::/8
  if (
    byte(bytes, 0) === 0x20 &&
    byte(bytes, 1) === 0x01 &&
    byte(bytes, 2) === 0x0d &&
    byte(bytes, 3) === 0xb8 // 2001:db8::/32 (documentação)
  ) {
    return true;
  }
  if (
    byte(bytes, 0) === 0x00 &&
    byte(bytes, 1) === 0x64 &&
    byte(bytes, 2) === 0xff &&
    byte(bytes, 3) === 0x9b &&
    bytes.slice(4, 12).every((b) => b === 0) // 64:ff9b::/96 (NAT64 — alcança IPv4)
  ) {
    return true;
  }


  const tenZeros = bytes.slice(0, 10).every((b) => b === 0);
  if (tenZeros && byte(bytes, 10) === 0xff && byte(bytes, 11) === 0xff) {
    return isDatabaseIpForbidden(
      `${byte(bytes, 12)}.${byte(bytes, 13)}.${byte(bytes, 14)}.${byte(bytes, 15)}`,
    );
  }
  if (tenZeros && byte(bytes, 10) === 0 && byte(bytes, 11) === 0) {
    const embedded = `${byte(bytes, 12)}.${byte(bytes, 13)}.${byte(bytes, 14)}.${byte(bytes, 15)}`;
    if (embedded !== "0.0.0.0") return isDatabaseIpForbidden(embedded);
  }
  return false;
}


export function isDatabaseIpForbidden(ip: string): boolean {
  if (isIPv4(ip)) {
    const target = ipv4ForInt(ip);
    if (target === null) return true;
    for (const [base, prefix] of RANGES_FORBIDDEN) {
      const baseInt = ipv4ForInt(base);
      if (baseInt === null) continue;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      if (((target & mask) >>> 0) === ((baseInt & mask) >>> 0)) return true;
    }
    return false;
  }

  if (isIPv6(ip)) {
    const bytes = ipv6ForBytes(ip);
    if (bytes === null) return true;
    return ipv6Forbidden(bytes);
  }

  return true; // nem IPv4 nem IPv6
}


function normalizeHost(host: string): string | null {
  const h = host.trim().replace(/^\[/, "").replace(/\]$/, "");
  if (h === "" || h.length > 255) return null;
  if (/[\s/\\]/.test(h)) return null;
  return h;
}

/**
 * Valida o destino: literal de IP é julgado direto; hostname é resolvido e
 * recusado se QUALQUER endereço cair em faixa proibida (rebinding devolve um …
 */
export async function validateDatabaseHost(host: string): Promise<HostResult> {
  const h = normalizeHost(host);
  if (h === null) return { ok: false, motivo: "host_invalido" };

  if (isIP(h) !== 0) {
    if (isDatabaseIpForbidden(h)) return { ok: false, motivo: "ip_especial" };
    return { ok: true, enderecos: [h] };
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(h, { all: true });
  } catch {

    return { ok: false, motivo: "dns_falhou" };
  }
  if (addresses.length === 0) return { ok: false, motivo: "dns_vazio" };

  for (const { address } of addresses) {
    if (isDatabaseIpForbidden(address)) return { ok: false, motivo: "ip_especial" };
  }
  return { ok: true, enderecos: addresses.map((e) => e.address) };
}
