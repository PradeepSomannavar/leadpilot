/**
 * O endereço que o provedor chama (spec §7a). O provedor só entrega aviso em
 * https público;
 */
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { env } from "@/lib/env";
import { urlPublicaUsavel } from "@/lib/escalacao/url-publica";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function urlDoWebhookDaCobranca(base: string, provedor: ProvedorDeCobranca, aceitaLoopback: boolean): string | null {
  const limpa = base.trim().replace(/\/+$/, "");
  if (!URL.canParse(limpa)) return null;
  const url = new URL(limpa);
  const publica = url.protocol === "https:" && urlPublicaUsavel(limpa);
  const deBancada = aceitaLoopback && LOOPBACK.has(url.hostname);
  return publica || deBancada ? `${limpa}/api/v1/webhooks/cobranca/${provedor}` : null;
}

/**
 * Para onde o provedor devolve o cliente (checkout, portal): Plano e cobrança da
 * empresa, PELA PONTE (`app/cobranca/volta`).
 */
export function urlDoPainelDaEmpresa(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=painel`;
}

/**
 * A volta de quem assina pelo hub da conta suspensa. Voltar a /app/settings/billing
 * não serve:
 */
export function urlDoHub(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=hub`;
}

export function urlDaContratacao(): string {
  return `${(env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/+$/, "")}/cobranca/volta?para=contratacao`;
}

/**
 * O destino da ponte `app/cobranca/volta`. Nada da query é refletido: só a
 * PRESENÇA de `voltou` e o valor exato `hub` escolhem entre destinos fixos.
 */
export function destinoDaVolta(params: URLSearchParams): string {
  const base = params.get("para") === "contratacao" ? "/cobranca/contratar?retomar=1"
    : params.get("para") === "hub" ? "/account-suspended" : "/app/settings/billing";
  return params.has("voltou") ? `${base}${base.includes("?") ? "&" : "?"}voltou=1` : base;
}
