

import { isIP } from "node:net";

import { isSpecialIp } from "@/lib/automation/outbound-ip";


export function clientIpFromHeaders(headers: Headers): string | null {
  const declared = process.env.IP_DO_CLIENTE_HEADER?.trim();
  if (declared) {
    const fromEdge = headers.get(declared)?.trim();
    if (fromEdge && isIP(fromEdge) !== 0) return fromEdge;
  }
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  const real = headers.get("x-real-ip")?.trim();
  return real || null;
}


export function clientIpForInet(headers: Headers): string | null {
  const raw = clientIpFromHeaders(headers);
  if (raw === null) return null;
  if (raw.includes("%") || raw.includes("/")) return null;
  return isIP(raw) === 0 ? null : raw;
}


const MARKERS_OF_PROXY = ["x-real-ip", "x-forwarded-server", "cf-connecting-ip", "forwarded"] as const;


export function cameThroughEdge(headers: Headers): boolean {
  if (MARKERS_OF_PROXY.some((name) => headers.has(name))) return true;
  if (headers.get("x-forwarded-proto")?.trim().toLowerCase() === "https") return true;
  const jumps = headers.get("x-forwarded-for");
  if (jumps === null) return false;
  return jumps.split(",").some((jump) => {
    const ip = jump.trim();
    return isIP(ip) === 0 || !isSpecialIp(ip);
  });
}
