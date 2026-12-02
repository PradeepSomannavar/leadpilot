import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { env } from "@/lib/env";
import { urlPublicaUsavel } from "@/lib/escalacao/url-publica";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function urlDoWebhookDaCobranca(base: string, provider: ProvedorDeCobranca, acceptsLoopback: boolean): string | null {
  const clean = base.trim().replace(/\/+$/, "");
  if (!URL.canParse(clean)) return null;
  const url = new URL(clean);
  const publishes = url.protocol === "https:" && urlPublicaUsavel(clean);
  const ofBench = acceptsLoopback && LOOPBACK.has(url.hostname);
  return publishes || ofBench ? `${clean}/api/v1/webhooks/cobranca/${provider}` : null;
}

export function urlDoPainelDaEmpresa(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=painel`;
}

export function urlDoHub(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=hub`;
}

export function urlDaContratacao(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=contratacao`;
}

export function destinoDaVolta(params: URLSearchParams): string {
  const base = params.get("para") === "contratacao" ? "/cobranca/contratar?retomar=1"
    : params.get("para") === "hub" ? "/account-suspended" : "/app/settings/billing";
  return params.has("voltou") ? `${base}${base.includes("?") ? "&" : "?"}voltou=1` : base;
}
