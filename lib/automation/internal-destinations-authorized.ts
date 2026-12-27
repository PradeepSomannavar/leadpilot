import { lookup } from "node:dns/promises";
import { isIPv4, isIPv6 } from "node:net";

import { assertSafeResolvedDestination, isSpecialIp } from "@/lib/automation/outbound-ip";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { seedInstallationRow } from "@/lib/auth/registration-policy";




export type DestinationOrigin = "instalacao" | "organizacao";


type Range = { base: number; mascara: number };


function ipv4ToInteger(text: string): number | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

function rangeOfEntry(entry: string): Range | null {
  const text = entry.trim();
  const [network, bits, ...rest] = text.split("/");
  if (rest.length > 0) return null;
  const base = ipv4ToInteger(network ?? "");
  if (base === null) return null;
  if (bits === undefined) return { base, mascara: 0xffffffff };
  if (!/^\d{1,2}$/.test(bits) || Number(bits) > 32) return null;
  const prefix = Number(bits);
  return { base, mascara: prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0 };
}


export function isDestinationEntryValid(entry: string): boolean {
  return rangeOfEntry(entry) !== null;
}


export function declaredRanges(entries: readonly string[]): Range[] {
  const output: Range[] = [];
  for (const entry of entries) {
    const range = rangeOfEntry(entry);
    if (range) output.push(range);
  }
  return output;
}


export function doesListCoverIp(ip: string, ranges: readonly Range[]): boolean {
  const target = ipv4ToInteger(ip);
  if (target === null) return false;
  return ranges.some((f) => ((target & f.mascara) >>> 0) === ((f.base & f.mascara) >>> 0));
}


export function baselineEntries(raw: string = env.AI_ALLOWED_INTERNAL_DESTINATIONS): string[] {
  return raw
    .split(",")
    .map((e) => e.trim())
    .filter((e) => e !== "");
}



const TTL_MS = 30_000;

type Memory = { readonly lista: readonly string[]; readonly expiraEm: number };

declare global {
  var __memoDosDestinosInternos: Memory | undefined;
  var __ultimosDestinosInternosConhecidos: readonly string[] | undefined;
  var __geracaoDosDestinosInternos: number | undefined;
}


export function invalidateInternalDestinations(): void {
  globalThis.__geracaoDosDestinosInternos = (globalThis.__geracaoDosDestinosInternos ?? 0) + 1;
  globalThis.__memoDosDestinosInternos = undefined;
}


export function forgetInternalDestinations(): void {
  globalThis.__memoDosDestinosInternos = undefined;
  globalThis.__ultimosDestinosInternosConhecidos = undefined;
  globalThis.__geracaoDosDestinosInternos = undefined;
}

const notified = new Set<string>();

function notifyOnce(key: string, context: Record<string, unknown>): void {
  if (notified.has(key)) return;
  notified.add(key);
  logger.warn(
    "destinos internos: não deu para ler do banco; vale o último valor conhecido ou o .env",
    context,
  );
}


export async function authorizedInternalDestinations(): Promise<readonly string[]> {
  const memory = globalThis.__memoDosDestinosInternos;
  if (memory && memory.expiraEm > Date.now()) return memory.lista;



  const generation = globalThis.__geracaoDosDestinosInternos ?? 0;
  const read = await readOfDatabase();

  if (read !== null) globalThis.__ultimosDestinosInternosConhecidos = read;
  const value = read ?? globalThis.__ultimosDestinosInternosConhecidos ?? baselineEntries();

  if ((globalThis.__geracaoDosDestinosInternos ?? 0) === generation) {
    globalThis.__memoDosDestinosInternos = { lista: value, expiraEm: Date.now() + TTL_MS };
  }
  return value;
}


async function readOfDatabase(): Promise<readonly string[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select("internal_destinations")
      .eq("id", 1)
      .maybeSingle();

    if (error) {
      notifyOnce(`leitura|${error.code ?? "?"}`, { codigo: error.code, detalhe: error.message });
      return null;
    }
    const raw = (data as { internal_destinations?: unknown } | null)?.internal_destinations;
    if (raw === null || raw === undefined) return baselineEntries();
    if (!Array.isArray(raw) || !raw.every((e) => typeof e === "string")) return null;
    return raw as string[];
  } catch (errorLocal) {
    notifyOnce("leitura|excecao", { detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal) });
    return null;
  }
}


export async function internalDestinationsState(): Promise<{
  readonly lista: readonly string[];
  readonly vemDoPiso: boolean;
  readonly piso: readonly string[];
}> {
  const minimum = baselineEntries();
  const fromDatabase = await readStoredList();
  return fromDatabase === null
    ? { lista: minimum, vemDoPiso: true, piso: minimum }
    : { lista: fromDatabase, vemDoPiso: false, piso: minimum };
}


async function readStoredList(): Promise<readonly string[] | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_settings")
      .select("internal_destinations")
      .eq("id", 1)
      .maybeSingle();
    if (error) return null;
    const raw = (data as { internal_destinations?: unknown } | null)?.internal_destinations;
    if (!Array.isArray(raw) || !raw.every((e) => typeof e === "string")) return null;
    return raw as string[];
  } catch {
    return null;
  }
}


export async function saveInternalDestinations(
  list: readonly string[],
  actorUserId: string,
): Promise<boolean> {
  try {


    if (!(await seedInstallationRow())) return false;
    const { error } = await createAdminClient()
      .from("platform_settings")
      .upsert(
        { id: 1, internal_destinations: [...list], updated_by: actorUserId },
        { onConflict: "id" },
      );
    if (error) {
      logger.error("destinos internos: não deu para gravar", {
        codigo: error.code,
        detalhe: error.message,
      });
      return false;
    }
    invalidateInternalDestinations();
    return true;
  } catch (errorLocal) {
    logger.error("destinos internos: gravação falhou", {
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return false;
  }
}




export async function destinationRejectionReason(
  address: string,
  origin: DestinationOrigin,
): Promise<string | null> {
  const ranges = origin === "instalacao" ? declaredRanges(await authorizedInternalDestinations()) : [];

  try {
    assertSafeOutboundUrl(address);
  } catch (errorLocal) {
    const code = errorLocal instanceof Error ? errorLocal.message : String(errorLocal);
    if (!(ranges.length > 0 && code === "unsafe_url:private_host")) return code;
  }

  const host = new URL(address).hostname;
  if (ranges.length === 0) {
    try {
      await assertSafeResolvedDestination(host);
      return null;
    } catch (errorLocal) {
      return errorLocal instanceof Error ? errorLocal.message : String(errorLocal);
    }
  }

  let ips: string[];
  if (isIPv4(host) || isIPv6(host)) {
    ips = [host];
  } else {
    try {
      ips = (await lookup(host, { all: true })).map((r) => r.address);
    } catch {
      return "unsafe_url:dns_failed";
    }
    if (ips.length === 0) return "unsafe_url:dns_empty";
  }

  for (const ip of ips) {
    if (isSpecialIp(ip) && !doesListCoverIp(ip, ranges)) return "unsafe_url:private_ip";
  }
  return null;
}


export function fetchOrganizationDestination(internal: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const refusal = await destinationRejectionReason(url, "organizacao");
    if (refusal) throw new Error(refusal);
    const res = await internal(input, { ...init, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) throw new Error("unsafe_url:redirect_not_followed");
    return res;
  };
}
