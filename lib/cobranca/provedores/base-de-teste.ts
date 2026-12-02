import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

function urlOfLoopback(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return (url.protocol === "http:" || url.protocol === "https:") && LOOPBACK.has(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

export function resolverBaseDeTeste(rawLocal: string, urlOfApp: string): string | null {
  const clean = rawLocal.trim();
  if (clean === "") return null;
  const base = urlOfLoopback(clean);
  if (base === null || urlOfLoopback(urlOfApp) === null) return null;
  return `${base.origin}${base.pathname.replace(/\/+$/, "")}`;
}

let notified = false;

export function baseDeTesteDaCobranca(): string | null {
  const rawLocal2 = env.COBRANCA_API_BASE_URL_TESTE ?? "";
  const base = resolverBaseDeTeste(rawLocal2, env.NEXT_PUBLIC_APP_URL ?? "");
  if (base === null && rawLocal2.trim() !== "" && !notified) {
    notified = true;
    logger.warn("cobranca.base_de_teste_ignorada", { motivo: "so_vale_em_loopback_com_o_app_em_loopback" });
  }
  return base;
}
