
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";

export const EXTERNAL_MCP_SETTINGS_KEY = "mcp_externo";


export interface ExternalMcpServer {
  endpoint: string;
  chave: string;
}


export interface ExternalMcpServerInput {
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


export function endpointHost(endpoint: string): string {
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
export function readExternalMcpEndpoint(settings: unknown): string | null {
  if (typeof settings !== "object" || settings === null) return null;
  const raw = (settings as Record<string, unknown>)[EXTERNAL_MCP_SETTINGS_KEY];
  if (typeof raw !== "object" || raw === null) return null;
  const { endpoint } = raw as Record<string, unknown>;
  if (!isEndpointValid(endpoint)) return null;
  return endpoint.trim();
}

/**
 * A prova textual anti-SSRF do ENDEREÇO no cadastro (item 4): recusa literal
 * privado, IPv6 literal e `http://` em produção, antes de qualquer gravação.
 */
export function checkSafeEndpoint(endpoint: string): void {
  if (!isEndpointValid(endpoint)) throw new Error("unsafe_url:invalid");
  assertSafeOutboundUrl(endpoint);
}


export function mergeExternalMcpServer(
  settings: unknown,
  entry: ExternalMcpServerInput,
): Record<string, unknown> {
  const current: Record<string, unknown> =
    typeof settings === "object" && settings !== null
      ? { ...(settings as Record<string, unknown>) }
      : {};

  const endpoint = entry.endpoint.trim();
  const key = entry.chave.trim();
  if (endpoint === "" || key === "") {
    delete current[EXTERNAL_MCP_SETTINGS_KEY];
    return current;
  }

  return { ...current, [EXTERNAL_MCP_SETTINGS_KEY]: { endpoint } };
}
