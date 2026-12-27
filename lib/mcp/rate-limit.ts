
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";

import { McpAuthError } from "./auth";
import type { McpAuthResult } from "./auth";
import type { McpToolCategory } from "./types";


export const CAP_PER_TOKEN = 60;
export const MAX_PER_ORGANIZATION = 600;
export const WRITE_CAP = 30;
export const WINDOW_SECONDS = 60;


const MCP_RATE_LIMITED = -32004;

/** Cobra os tetos ANTES de a tool rodar. Estoura `McpAuthError(-32004)`. */
export async function checkMcpCap(
  auth: McpAuthResult,
  category: McpToolCategory,
): Promise<void> {
  const isWrite = category === "write";



  const byToken = await checkRateLimit(
    `mcp:tok:${auth.apiTokenId}`,
    CAP_PER_TOKEN,
    WINDOW_SECONDS,
  );
  if (!byToken.allowed) throw refusal("token");

  const byOrganization = await checkRateLimit(
    `mcp:org:${auth.organizationId}`,
    MAX_PER_ORGANIZATION,
    WINDOW_SECONDS,
  );
  if (!byOrganization.allowed) throw refusal("organização");

  if (!isWrite) return;

  const byWrite = await checkRateLimit(
    `mcp:w:${auth.apiTokenId}`,
    WRITE_CAP,
    WINDOW_SECONDS,
  );
  if (!byWrite.allowed) throw refusal("escrita");
}


function refusal(which: string): McpAuthError {
  return new McpAuthError(
    MCP_RATE_LIMITED,
    429,
    `MCP call cap exceeded (${which}). Try again in ${WINDOW_SECONDS}s.`,
  );
}
