/**
 * Os dois endereços PÚBLICOS do OAuth por contato, derivados da URL pública já
 * configurada na instalação (`NEXT_PUBLIC_APP_URL`) — nunca de cabeçalho da …
 */
import { env } from "@/lib/env";

export const MCP_CALLBACK_PATH = "/api/v1/mcp-oauth/callback";
export const MCP_START_PATH = "/api/v1/mcp-oauth/iniciar";

function base(): string {
  return (env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function mcpCallbackUrl(serverId: string): string {
  return `${base()}${MCP_CALLBACK_PATH}/${encodeURIComponent(serverId)}`;
}

export function mcpStartUrl(state: string): string {
  return `${base()}${MCP_START_PATH}/${encodeURIComponent(state)}`;
}
