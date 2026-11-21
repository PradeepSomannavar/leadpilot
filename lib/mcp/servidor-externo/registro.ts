/**
 * O registro de um servidor MCP externo (#2147) — e a leitura que o turno faz
 * antes de decidir se existe algum.
 */
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";

export const BOLSO_MCP_EXTERNO = "mcp_externo";

/** O que se guarda e o que se chama: endereço do servidor e chave de acesso. */
export interface ServidorMcpExterno {
  endpoint: string;
  chave: string;
}

/** O que a action de registro recebe da tela. */
export interface EntradaServidorMcpExterno {
  endpoint: string;
  chave: string;
}

function ehEndpointValido(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.trim() === "") return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  // SEGREDO NO ENDEREÇO (item 5): `?token=` e `#...` seriam gravados no bolso,
  // levados para o `api_audit_log` (append-only) e para o log de erro.
  if (url.search !== "" || url.hash !== "") return false;
  return true;
}

/**
 * O HOST do endpoint — a única parte que pode ir para log, para auditoria e
 * para a tela.
 */
export function hostDoEndpoint(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/**
 * O ENDEREÇO registrado, ou `null` — inclusive quando o bolso existe mas está
 * malformado. NUNCA lança:
 */
export function lerEndpointMcpExterno(settings: unknown): string | null {
  if (typeof settings !== "object" || settings === null) return null;
  const bruto = (settings as Record<string, unknown>)[BOLSO_MCP_EXTERNO];
  if (typeof bruto !== "object" || bruto === null) return null;
  const { endpoint } = bruto as Record<string, unknown>;
  if (!ehEndpointValido(endpoint)) return null;
  return endpoint.trim();
}

/**
 * A prova textual anti-SSRF do ENDEREÇO no cadastro (item 4): recusa literal
 * privado, IPv6 literal e `http://` em produção, antes de qualquer gravação.
 */
export function conferirEndpointSeguro(endpoint: string): void {
  if (!ehEndpointValido(endpoint)) throw new Error("unsafe_url:invalid");
  assertSafeOutboundUrl(endpoint);
}

/**
 * Merge em dois níveis: lê, troca SÓ `mcp_externo` e grava o objeto inteiro de
 * volta — os outros bolsos de `settings` saem daqui como entraram.
 */
export function mesclarServidorMcpExterno(
  settings: unknown,
  entrada: EntradaServidorMcpExterno,
): Record<string, unknown> {
  const atual: Record<string, unknown> =
    typeof settings === "object" && settings !== null
      ? { ...(settings as Record<string, unknown>) }
      : {};

  const endpoint = entrada.endpoint.trim();
  const chave = entrada.chave.trim();
  if (endpoint === "" || chave === "") {
    delete atual[BOLSO_MCP_EXTERNO];
    return atual;
  }

  return { ...atual, [BOLSO_MCP_EXTERNO]: { endpoint } };
}
