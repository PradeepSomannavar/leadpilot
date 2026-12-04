
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";

import { McpAuthError } from "./auth";
import type { McpAuthResult } from "./auth";
import type { McpToolCategory } from "./types";


export const TETO_POR_TOKEN = 60;
export const TETO_POR_ORGANIZACAO = 600;
export const TETO_DE_ESCRITA = 30;
export const JANELA_SEGUNDOS = 60;


const MCP_RATE_LIMITED = -32004;

/** Cobra os tetos ANTES de a tool rodar. Estoura `McpAuthError(-32004)`. */
export async function verificarTetoMcp(
  auth: McpAuthResult,
  category: McpToolCategory,
): Promise<void> {
  const isWrite = category === "write";



  const byToken = await checkRateLimit(
    `mcp:tok:${auth.apiTokenId}`,
    TETO_POR_TOKEN,
    JANELA_SEGUNDOS,
  );
  if (!byToken.allowed) throw refusal("token");

  const byOrganization = await checkRateLimit(
    `mcp:org:${auth.organizationId}`,
    TETO_POR_ORGANIZACAO,
    JANELA_SEGUNDOS,
  );
  if (!byOrganization.allowed) throw refusal("organização");

  if (!isWrite) return;

  const byWrite = await checkRateLimit(
    `mcp:w:${auth.apiTokenId}`,
    TETO_DE_ESCRITA,
    JANELA_SEGUNDOS,
  );
  if (!byWrite.allowed) throw refusal("escrita");
}


function refusal(which: string): McpAuthError {
  return new McpAuthError(
    MCP_RATE_LIMITED,
    429,
    `MCP call cap exceeded (${which}). Try again in ${JANELA_SEGUNDOS}s.`,
  );
}
