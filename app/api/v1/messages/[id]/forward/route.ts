/**
 * POST /api/v1/messages/[id]/forward — forwards a message to another
 * conversation of the organization (#2835).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { requestKey, withIdempotency, type IdempotentOutcome } from "@/lib/api/idempotency";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { forwardMessage as forwardInboxMessage } from "@/lib/inbox/encaminhar-mensagem";
import { createClient } from "@/lib/supabase/server";
import type { Message } from "@/lib/types/messaging";

interface Ctx {
  params: Promise<{ id: string }>;
}

const ENDPOINT = "POST /api/v1/messages/[id]/forward";

/** The body: only the destination conversation. The content comes from the source message. */
const bodySchema = z.object({ conversation_id: z.string().uuid() });

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Writing is agent+ — the SAME rule as `POST /api/v1/messages` (who can
  // send can forward; forwarding is sending).
  const authz = await requireRole("agent", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await req.json());
  } catch {
    return fail("validation_failed", t("Choose a destination conversation."), 422, { requestId });
  }

  // `apiClient` stamps an Idempotency-Key on every POST — but draws a NEW
  // key when none comes (`lib/api/client.ts`:
  const key = requestKey(req);
  if (key !== null && !z.string().uuid().safeParse(key).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  const supabase = await createClient();
  const forwardMessage = () =>
    forwardInboxMessage(
      supabase,
      {
        organization_id: authz.org.orgId,
        actor: { type: "user", id: authz.user.id },
        requestId,
        idioma: authz.user.idioma,
      },
      // The route is SESSION-based (browser): that's what lets the rule "the conversation
      // stays with whoever answered" hold when forwarding, as when sending.
      { messageId: id, conversationIdDestino: body.conversation_id, via: "session" },
    );
  try {
    const outcome: IdempotentOutcome<Message> =
      key === null
        ? { tipo: "executou", resposta: await forwardMessage(), status: 201 }
        : await withIdempotency({
            db: supabase,
            organizationId: authz.org.orgId,
            endpoint: ENDPOINT,
            chave: key,
            // The source message comes from the path: it's part of the identity.
            corpo: { message_id: id, conversation_id: body.conversation_id },
            executar: async () => ({ resposta: await forwardMessage(), status: 201 }),
          });

    if (outcome.tipo === "conflito") {
      return fail(
        "idempotency_conflict",
        t("This idempotency key has already been used with different content."),
        409,
        { requestId },
      );
    }
    if (outcome.tipo === "em_curso") {
      return fail(
        "idempotency_in_progress",
        t("The same request is still in progress. Try again in a moment."),
        409,
        { requestId },
      );
    }
    return ok(outcome.resposta, { status: 201, requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        requestId,
        // The 24h window refusal carries `use: "template"` in `details`.
        ...(err.details !== undefined ? { details: err.details as Record<string, unknown> } : {}),
      });
    }
    throw err;
  }
}
