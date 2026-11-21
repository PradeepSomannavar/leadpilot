/** Teto de chamadas do MCP server (Spec 11 §7). */
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";

import { McpAuthError } from "./auth";
import type { McpAuthResult } from "./auth";
import type { McpToolCategory } from "./types";

/** Spec 11 §7 — os três números, em um lugar só. */
export const TETO_POR_TOKEN = 60;
export const TETO_POR_ORGANIZACAO = 600;
export const TETO_DE_ESCRITA = 30;
export const JANELA_SEGUNDOS = 60;

/** MCP error code para 429 (Spec 11 §2.3). */
const MCP_RATE_LIMITED = -32004;

/** Cobra os tetos ANTES de a tool rodar. Estoura `McpAuthError(-32004)`. */
export async function verificarTetoMcp(
  auth: McpAuthResult,
  categoria: McpToolCategory,
): Promise<void> {
  const ehEscrita = categoria === "write";

  // Sequencial, e não `Promise.all`: o `allowed` de cada bucket INCREMENTA o
  // contador.
  const porToken = await checkRateLimit(
    `mcp:tok:${auth.apiTokenId}`,
    TETO_POR_TOKEN,
    JANELA_SEGUNDOS,
  );
  if (!porToken.allowed) throw recusa("token");

  const porOrganizacao = await checkRateLimit(
    `mcp:org:${auth.organizationId}`,
    TETO_POR_ORGANIZACAO,
    JANELA_SEGUNDOS,
  );
  if (!porOrganizacao.allowed) throw recusa("organização");

  if (!ehEscrita) return;

  const porEscrita = await checkRateLimit(
    `mcp:w:${auth.apiTokenId}`,
    TETO_DE_ESCRITA,
    JANELA_SEGUNDOS,
  );
  if (!porEscrita.allowed) throw recusa("escrita");
}

/** A mensagem diz QUAL teto e QUANDO tentar de novo. */
function recusa(qual: string): McpAuthError {
  return new McpAuthError(
    MCP_RATE_LIMITED,
    429,
    `MCP call cap exceeded (${qual}). Try again in ${JANELA_SEGUNDOS}s.`,
  );
}
