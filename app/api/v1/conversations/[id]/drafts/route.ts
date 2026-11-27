import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { chaveDaRequisicao, comIdempotencia } from "@/lib/api/idempotency";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { validateRequest } from "@/lib/schemas";
import {
  criarRascunho,
  JANELA_MAXIMA_HORAS,
  JANELA_PADRAO_HORAS,
  TEXTO_MAXIMO,
} from "@/lib/inbox/rascunho-sugerido";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** What the route returns, also stored in the idempotency receipt. */
type DraftResponse = { draft_id: string; url: string };

/** Endpoint tag in the idempotency receipt. A different route uses a different receipt. */
const ENDPOINT = "/api/v1/conversations/[id]/drafts";

/**
 * POST /api/v1/conversations/[id]/drafts — creates a draft suggested by an
 * integration (issue #1611).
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
  // The token branch has no language, so use the product default.
  const t = (text: string) => traduzir(text, authz.idioma ?? IDIOMA_PADRAO);

  const writeLimit = await tetoDeEscritaDoToken(authz, "drafts", requestId);
  if (writeLimit) return writeLimit;

  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("validation_error", t("Invalid conversation."), 422, { requestId });
  }

  let input;
  try {
    input = await validateRequest(
      z.object({
        texto: z.string().min(1).max(TEXTO_MAXIMO),
        origem: z.string().trim().min(1).max(64).default("integracao"),
        expira_em_horas: z
          .number()
          .int()
          .min(1)
          .max(JANELA_MAXIMA_HORAS)
          .default(JANELA_PADRAO_HORAS),
      }),
      req,
    );
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  // If present, Idempotency-Key must be a UUID, following `message-templates`
  // and the contract (spec 01 §7.3).
  const idempotencyKey = chaveDaRequisicao(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  // Capture values before the closure: `create()` is a hoisted declaration, and
  // TypeScript does not carry the `authz.ok` narrowing or the `let` type into it.
  const { supabase, organizationId, actor, apiTokenId } = authz;
  const data = input;

  /**
   * The effect. Intentionally throws on failure: a receipt for a failed operation
   * would be worse than no idempotency, since retries would replay the failure …
   */
  async function create(): Promise<DraftResponse> {
    const result = await criarRascunho(supabase, {
      organizationId,
      conversationId: id,
      texto: data.texto,
      origem: data.origem,
      expiraEmHoras: data.expira_em_horas,
      apiTokenId: apiTokenId ?? null,
    });

    if (!result.ok) {
      if (result.motivo === "conversa_nao_encontrada") {
        throw new ApiError(404, "not_found", undefined, requestId, t("Conversation not found."));
      }
      const message =
        result.motivo === "origem_invalida"
          ? "Invalid draft source."
          : "Invalid draft text.";
      throw new ApiError(422, "validation_error", undefined, requestId, t(message));
    }

    await audit({
      action: "conversation.draft_created",
      actorUserId: actor.type === "user" ? actor.id : null,
      actorApiTokenId: apiTokenId ?? null,
      organizationId,
      resourceType: "conversation",
      resourceId: id,
      requestId,
      metadata: { draft_id: result.draftId, origem: data.origem },
    });

    return { draft_id: result.draftId, url: result.url };
  }

  try {
    // Without a key, use the existing path. A key is provided only when the
    // caller wants safe retries.
    const outcome =
      idempotencyKey === null
        ? ({ tipo: "executou", resposta: await create(), status: 201 } as const)
        : await comIdempotencia({
            db: supabase,
            organizationId,
            endpoint: ENDPOINT,
            chave: idempotencyKey,
            // The path is included in the body: the SAME key on ANOTHER
            // conversation is a conflict, not a replay of the first draft.
            corpo: { conversation_id: id, ...data },
            executar: async () => ({ resposta: await create(), status: 201 }),
          });

    if (outcome.tipo === "conflito") {
      return fail(
        "idempotency_conflict",
        t("This idempotency key has already been used with different content."),
        409,
        { requestId },
      );
    }
    // `em_curso` is not a conflict: the key is CORRECT, and retrying will resolve it.
    if (outcome.tipo === "em_curso") {
      return fail(
        "idempotency_in_progress",
        t("The same request is still in progress. Try again in a moment."),
        409,
        { requestId },
      );
    }

    return ok(outcome.resposta, { status: 201, requestId });
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code, error.message, error.status, { requestId });
    throw error;
  }
}
