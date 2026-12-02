import { env } from "@/lib/env";

export function basePublicaDaInstalacao(req: { headers: Headers; nextUrl: URL }): string {
  const configured = env.NEXT_PUBLIC_APP_URL;
  const usable = configured && !configured.includes("placeholder.invalid") ? configured : null;
  const base = usable ?? req.headers.get("origin") ?? `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  return base.replace(/\/+$/, "");
}

export function basePublicaDoWebhookMeta(req: { headers: Headers; nextUrl: URL }): string {
  const configuredLocal = env.META_WEBHOOK_BASE_URL.trim();
  if (configuredLocal && !configuredLocal.includes("placeholder.invalid")) {
    return configuredLocal.replace(/\/+$/, "");
  }
  return basePublicaDaInstalacao(req);
}

const MACHINE_LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

export function enderecoDaPropriaMaquina(url: string): boolean {
  try {
    return MACHINE_LOCAL.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function basePublicaConfiguradaDaInstalacao(options: { aceitarMaquinaLocal: boolean }): string | null {
  const configuredLocal2 = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configuredLocal2 || configuredLocal2.includes("placeholder.invalid")) return null;
  if (!options.aceitarMaquinaLocal && enderecoDaPropriaMaquina(configuredLocal2)) return null;
  return configuredLocal2.replace(/\/+$/, "");
}
