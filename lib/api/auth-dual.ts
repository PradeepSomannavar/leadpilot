/** Resolução de identidade para rotas que atendem NAVEGADOR e SERVIDOR. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { type NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import type { Actor } from "@/lib/api/handlers/types";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { Role } from "@/lib/auth/types";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  McpAuthError,
  ensureRole,
  ensureScope,
  extractBearer,
  validateBearerToken,
} from "@/lib/mcp/auth";
import { JANELA_SEGUNDOS, TETO_DE_ESCRITA, TETO_POR_ORGANIZACAO } from "@/lib/mcp/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type AuthDual =
  | {
      ok: true;
      organizationId: string;
      actor: Actor;
      supabase: SupabaseClient;
      idioma?: Idioma;
      /** Por onde a identidade entrou. Útil para audit e para decidir texto de erro. */
      via: "session" | "token";
      /** Escopos do Bearer (`api_tokens.scopes`), só no modo token (#1613). */
      scopes?: string[];
      /** Id da linha do token (`api_tokens.id`) — o `actor_api_token_id` do audit. */
      apiTokenId?: string;
    }
  | { ok: false; response: Response };

export interface AuthDualOptions {
  /** Correlaciona a resposta com o audit log. */
  requestId: string;
  /** `resource_type` gravado no audit `authz.denied` (ex.: "messages"). */
  resource: string;
  /** Rank mínimo exigido nos DOIS modos (salvo `tokenRole`). */
  role: Role;
  /** Scope exigido do token. Rotas de escrita usam `mcp:write`. */
  scope: string;
  /**
   * Rank mínimo do TOKEN, quando a tool MCP da mesma escrita exige mais que a
   * sessão. Sem isto a rota REST vira atalho:
   */
  tokenRole?: Role;
}

/**
 * Aceita sessão OU token de servidor, devolvendo sempre a mesma forma para o
 * handler. O chamador não precisa saber por onde a identidade entrou.
 */
export async function resolveAuthDual(
  req: NextRequest,
  { requestId, resource, role, scope, tokenRole }: AuthDualOptions,
): Promise<AuthDual> {
  const authHeader = req.headers.get("authorization");

  if (extractBearer(authHeader)) {
    let auth;
    try {
      auth = await validateBearerToken(authHeader);
    } catch (err) {
      if (err instanceof McpAuthError) {
        return {
          ok: false,
          response: fail(
            err.codigo ?? (err.httpStatus === 401 ? "unauthenticated" : "forbidden"),
            err.message,
            err.httpStatus,
            { requestId },
          ),
        };
      }
      throw err;
    }

    try {
      ensureScope(auth.scopes, scope);
      ensureRole(auth.role, tokenRole ?? role);
    } catch (err) {
      if (err instanceof McpAuthError) {
        return {
          ok: false,
          response: fail("forbidden_role", err.message, err.httpStatus, { requestId }),
        };
      }
      throw err;
    }

    // organization_id vem do TOKEN (fonte confiável), nunca do cliente.
    return {
      ok: true,
      organizationId: auth.organizationId,
      actor: auth.actor,
      supabase: createAdminClient(),
      via: "token",
      scopes: auth.scopes,
      apiTokenId: auth.apiTokenId,
    };
  }

  const authz = await requireRole(role, { requestId, resource });
  if (!authz.ok) return { ok: false, response: authz.response };
  return {
    ok: true,
    organizationId: authz.org.orgId,
    actor: { type: "user", id: authz.user.id },
    supabase: await createClient(),
    idioma: authz.user.idioma,
    via: "session",
  };
}

/**
 * Teto de escrita POR TOKEN e agregado POR ORGANIZAÇÃO — os mesmos números de
 * `/api/v1/messages` e do MCP (`lib/mcp/rate-limit.ts`, #1491).
 */
export async function tetoDeEscritaDoToken(
  authz: Extract<AuthDual, { ok: true }>,
  recurso: string,
  requestId: string,
): Promise<Response | null> {
  if (authz.via !== "token") return null;
  const { actor, organizationId } = authz;
  const tokenId = actor.type === "ai_agent" ? (actor.api_token_id ?? actor.id) : actor.id;

  // Sequencial de propósito: `checkRateLimit` INCREMENTA ao consultar, e a
  // chamada já recusada pelo teto do token não deve gastar a cota da org.
  const teto = await checkRateLimit(`${recurso}:tok:${tokenId}`, TETO_DE_ESCRITA, JANELA_SEGUNDOS);
  if (!teto.allowed) {
    return fail("rate_limited", "Too many requests.", 429, {
      requestId,
      headers: { "Retry-After": String(JANELA_SEGUNDOS) },
    });
  }
  const tetoOrg = await checkRateLimit(
    `${recurso}:org:${organizationId}`,
    TETO_POR_ORGANIZACAO,
    JANELA_SEGUNDOS,
  );
  if (!tetoOrg.allowed) {
    return fail("rate_limited", "Too many requests for organization.", 429, {
      requestId,
      headers: { "Retry-After": String(JANELA_SEGUNDOS) },
    });
  }
  return null;
}
