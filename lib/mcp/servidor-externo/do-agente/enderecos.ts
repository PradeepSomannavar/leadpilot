/**
 * Os dois endereços PÚBLICOS do OAuth por contato, derivados da URL pública já
 * configurada na instalação (`NEXT_PUBLIC_APP_URL`) — nunca de cabeçalho da …
 */
import { env } from "@/lib/env";

export const CAMINHO_DO_CALLBACK_MCP = "/api/v1/mcp-oauth/callback";
export const CAMINHO_DO_INICIO_MCP = "/api/v1/mcp-oauth/iniciar";

function base(): string {
  return (env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function urlDoCallbackMcp(servidorId: string): string {
  return `${base()}${CAMINHO_DO_CALLBACK_MCP}/${encodeURIComponent(servidorId)}`;
}

export function urlDeInicioMcp(state: string): string {
  return `${base()}${CAMINHO_DO_INICIO_MCP}/${encodeURIComponent(state)}`;
}
