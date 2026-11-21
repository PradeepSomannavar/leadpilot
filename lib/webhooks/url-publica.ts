/** A base pública desta instalação — o endereço que o operador cola no painel da Meta. */
import { env } from "@/lib/env";

/** Aceita `NextRequest` e qualquer objeto com estas duas peças (testes). */
export function basePublicaDaInstalacao(req: { headers: Headers; nextUrl: URL }): string {
  const configurada = env.NEXT_PUBLIC_APP_URL;
  const usavel = configurada && !configurada.includes("placeholder.invalid") ? configurada : null;
  const base = usavel ?? req.headers.get("origin") ?? `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  // A barra final virou responsabilidade DESTE módulo ao unificar as três cópias:
  return base.replace(/\/+$/, "");
}

/**
 * A base do callback da META — e só dela (#1426). `META_WEBHOOK_BASE_URL`, quando
 * definida, deixa o painel numa rede privada e expõe à Meta só `/api/v1/webhooks/meta/*`.
 */
export function basePublicaDoWebhookMeta(req: { headers: Headers; nextUrl: URL }): string {
  const configurada = env.META_WEBHOOK_BASE_URL.trim();
  if (configurada && !configurada.includes("placeholder.invalid")) {
    return configurada.replace(/\/+$/, "");
  }
  return basePublicaDaInstalacao(req);
}

const MAQUINA_LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

/** O endereço aponta para a própria máquina? URL inválida conta como não. */
export function enderecoDaPropriaMaquina(url: string): boolean {
  try {
    return MAQUINA_LOCAL.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** A base pública CONFIGURADA da instalação — sem cair na requisição. */
export function basePublicaConfiguradaDaInstalacao(opcoes: { aceitarMaquinaLocal: boolean }): string | null {
  const configurada = env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configurada || configurada.includes("placeholder.invalid")) return null;
  if (!opcoes.aceitarMaquinaLocal && enderecoDaPropriaMaquina(configurada)) return null;
  return configurada.replace(/\/+$/, "");
}
