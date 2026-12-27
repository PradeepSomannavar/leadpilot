
import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";


function ipv4ToInt(ip: string): number | null {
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


const RANGES_IPV4: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], 
  ["10.0.0.0", 8], // privada
  ["100.64.0.0", 10], // CGNAT — ausente do guard textual
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local — inclui o metadata de nuvem
  ["172.16.0.0", 12], 
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // TEST-NET-1
  ["192.168.0.0", 16], // privada
  ["198.18.0.0", 15], // benchmark
  ["198.51.100.0", 24], // TEST-NET-2
  ["203.0.113.0", 24], // TEST-NET-3
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservada (inclui 255.255.255.255)
];

export function isSpecialIp(ip: string): boolean {
  if (isIPv4(ip)) {
    const target = ipv4ToInt(ip);
    if (target === null) return true; 
    for (const [base, prefix] of RANGES_IPV4) {
      const baseInt = ipv4ToInt(base);
      if (baseInt === null) continue;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      if ((target & mask) >>> 0 === (baseInt & mask) >>> 0) return true;
    }
    return false;
  }

  if (isIPv6(ip)) {
    const normal = ip.toLowerCase();

    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(normal);
    if (mapped?.[1]) return isSpecialIp(mapped[1]);
    if (normal === "::" || normal === "::1") return true;
    if (normal.startsWith("fe80")) return true; // link-local
    if (/^f[cd]/.test(normal)) return true; // ULA fc00::/7
    if (normal.startsWith("ff")) return true; // multicast
    if (normal.startsWith("2001:db8")) return true; 
    if (normal.startsWith("64:ff9b")) return true; 
    return false;
  }

  return true; // nem IPv4 nem IPv6: não é destino que se saiba julgar
}


export async function assertSafeResolvedDestination(hostname: string): Promise<void> {

  if (isIPv4(hostname) || isIPv6(hostname)) {
    if (isSpecialIp(hostname)) throw new Error("unsafe_url:private_ip");
    return;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {


    // falhar aberto custa a rede interna.
    throw new Error("unsafe_url:dns_failed");
  }

  if (addresses.length === 0) throw new Error("unsafe_url:dns_empty");
  for (const { address } of addresses) {
    if (isSpecialIp(address)) throw new Error("unsafe_url:private_ip");
  }
}
