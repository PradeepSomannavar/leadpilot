
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";

export const BOLSO_MCP_EXTERNO = "mcp_externo";


export interface ServidorMcpExterno {
  endpoint: string;
  chave: string;
}


export interface EntradaServidorMcpExterno {
  endpoint: string;
  chave: string;
}

function isEndpointValid(endpoint: unknown): endpoint is string {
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

  if (url.search !== "" || url.hash !== "") return false;
  return true;
}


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
  const raw = (settings as Record<string, unknown>)[BOLSO_MCP_EXTERNO];
  if (typeof raw !== "object" || raw === null) return null;
  const { endpoint } = raw as Record<string, unknown>;
  if (!isEndpointValid(endpoint)) return null;
  return endpoint.trim();
}

/**
 * A prova textual anti-SSRF do ENDEREÇO no cadastro (item 4): recusa literal
 * privado, IPv6 literal e `http://` em produção, antes de qualquer gravação.
 */
export function conferirEndpointSeguro(endpoint: string): void {
  if (!isEndpointValid(endpoint)) throw new Error("unsafe_url:invalid");
  assertSafeOutboundUrl(endpoint);
}


export function mesclarServidorMcpExterno(
  settings: unknown,
  entry: EntradaServidorMcpExterno,
): Record<string, unknown> {
  const current: Record<string, unknown> =
    typeof settings === "object" && settings !== null
      ? { ...(settings as Record<string, unknown>) }
      : {};

  const endpoint = entry.endpoint.trim();
  const key = entry.chave.trim();
  if (endpoint === "" || key === "") {
    delete current[BOLSO_MCP_EXTERNO];
    return current;
  }

  return { ...current, [BOLSO_MCP_EXTERNO]: { endpoint } };
}
