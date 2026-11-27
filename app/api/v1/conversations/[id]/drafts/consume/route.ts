import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { validateRequest } from "@/lib/schemas";
import { consumirRascunho } from "@/lib/inbox/rascunho-sugerido";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST /api/v1/conversations/[id]/drafts/consume — "I used the suggested text"
 * (issue #1611).
 */
export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "conversations",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  // This is in PUBLIC_PATHS: the Bearer reaches the handler, and the token's
  // write limit is the only one counting its calls (without this limit, there is no …
  const writeLimit = await tetoDeEscritaDoToken(authz, "drafts.consume", requestId);
  if (writeLimit) return writeLimit;
  const t = (text: string) => traduzir(text, authz.idioma ?? IDIOMA_PADRAO);

  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("validation_error", t("Invalid conversation."), 422, { requestId });
  }

  let input;
  try {
    input = await validateRequest(z.object({ draft_id: z.string().uuid() }), req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  const userId = authz.actor.type === "user" ? authz.actor.id : null;
  const consumed = await consumirRascunho(authz.supabase, {
    organizationId: authz.organizationId,
    conversationId: id,
    draftId: input.draft_id,
    userId,
  });

  if (consumed) {
    await audit({
      action: "conversation.draft_used",
      actorUserId: userId,
      actorApiTokenId: authz.apiTokenId ?? null,
      organizationId: authz.organizationId,
      resourceType: "conversation",
      resourceId: id,
      requestId,
      metadata: { draft_id: input.draft_id },
    });
  }

  return ok({ consumido: consumed }, { requestId });
}
