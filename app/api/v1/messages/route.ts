import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/messages — sends an outbound message (handler in ./_handler.ts). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { resolveAuthDual } from "@/lib/api/auth-dual";
import { chaveDaRequisicao, comIdempotencia, type DesfechoIdempotente } from "@/lib/api/idempotency";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { roleAtLeast } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { assumirConversaAposEnvio } from "@/lib/inbox/assumir-conversa-apos-envio";
import { JANELA_SEGUNDOS, TETO_DE_ESCRITA, TETO_POR_ORGANIZACAO } from "@/lib/mcp/rate-limit";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import {
  depsDoRitmo,
  registrarEnvioPorToken,
  segurarEnvioPorToken,
  type EnvioSegurado,
} from "@/lib/messaging/ritmo-do-envio-por-token";
import {
  sendMessagePorTelefoneSchema,
  validateRequest,
  type SendMessageInput,
  type SendMessagePorTelefoneInput,
} from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Message } from "@/lib/types/messaging";

import { sendMessageHandler } from "./_handler";

export const dynamic = "force-dynamic";

/**
 * Idempotency receipt endpoint tag (#1613, item A). Changing the route changes the
 * receipt — and the method is in the tag because the SAME route with GET doesn't store …
 */
const ENDPOINT = "POST /api/v1/messages";
/** Scope a token needs to send `on_behalf_of_user_id` (#1613, item C). */
const ON_BEHALF_SCOPE = "messages:on_behalf";
/** Minimum role of the person named "on behalf of": attendant or above. */
const MINIMUM_ON_BEHALF_ROLE = "agent";

/**
 * The DeskVoice connector sends `{ "to": "+55…", "text": "…", "callId": "…" }`;
 * this route required `conversation_id` and the two ends never met.
 */
async function conversationForPhone(p: {
  organizationId: string;
  telefone: string;
  requestId: string;
  t: (text: string) => string;
}): Promise<string> {
  try {
    const opened = await openSharedContactConversation(createAdminClient(), p.organizationId, {
      phone_number: p.telefone.trim(),
    });
    return opened.conversation_id;
  } catch (err) {
    // Refusals are the SAME as the sibling `open-with-contact` route, with the same
    // numbers: there's only one helper, so error translation is shared too.
    const reason = err instanceof Error ? err.message : "open_failed";
    if (reason === "invalid_phone") {
      throw new ApiError(
        422,
        "validation_error",
        { campo: "phone_number" },
        p.requestId,
        p.t("Invalid phone number."),
      );
    }
    if (reason === "session_not_found") {
      throw new ApiError(
        404,
        "not_found",
        undefined,
        p.requestId,
        p.t("Channel session not found."),
      );
    }
    if (reason === "session_unavailable") {
      throw new ApiError(
        409,
        "state_conflict",
        undefined,
        p.requestId,
        p.t("This channel is turned off or down. Reactivate the connection or choose another channel."),
      );
    }
    if (reason === "contact_personal") {
      throw new ApiError(403, "forbidden", undefined, p.requestId, p.t("Contact marked as personal."));
    }
    throw new ApiError(
      500,
      "internal_error",
      undefined,
      p.requestId,
      p.t("Couldn't open this phone number's conversation."),
    );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // spec 13 §4: writing is agent+ (viewer is read-only).
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "messages",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const { supabase, organizationId, actor, idioma } = authz;

  // The body accepts ONE OF TWO identifiers (#4513): `conversation_id`, as
  // always, or `phone_number` — what the DeskVoice connector sends.
  let parsedInput: SendMessagePorTelefoneInput;
  try {
    parsedInput = await validateRequest(sendMessagePorTelefoneSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  const t = (text: string) => traduzir(text, idioma ?? "en");

  /**
   * Choosing "`conversation_id` wins" would be a choice, and a choice here is
   * a guess:
   */
  if (parsedInput.conversation_id && parsedInput.phone_number?.trim()) {
    return fail(
      "ambiguous_target",
      t("Provide conversation_id or phone_number — both together don't say which conversation to send to."),
      422,
      { requestId, details: { campos: ["conversation_id", "phone_number"] } },
    );
  }

  // Idempotency-Key, when present, must be a UUID — same rule as
  // `message-templates` and the contract (spec 01 §7.3).
  const key = chaveDaRequisicao(req);
  if (key !== null && !z.string().uuid().safeParse(key).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  /**
   * The token belongs to the organization, not a person. When someone in the other system
   * DECIDED on the message, the conversation must store who …
   */
  let onBehalf: HandlerCtx["onBehalfOf"];
  if (parsedInput.on_behalf_of_user_id) {
    // The browser session has no scopes — and doesn't need them: whoever types in the
    // CRM already IS the person, and "on behalf of" only exists for token sends.
    if (authz.via !== "token" || !(authz.scopes ?? []).includes(ON_BEHALF_SCOPE)) {
      return fail(
        "forbidden",
        t("Sending on behalf of another user requires the messages:on_behalf scope."),
        403,
        { requestId },
      );
    }

    // An ACTIVE member of this organization with attendant role or higher.
    const { data: member, error: memberError } = await supabase
      .from("user_organizations")
      .select("user_id, role, revoked_at")
      .eq("organization_id", organizationId)
      .eq("user_id", parsedInput.on_behalf_of_user_id)
      .is("revoked_at", null)
      .maybeSingle();
    if (memberError) {
      return fail(
        "internal_error",
        t("Could not read the member specified in on_behalf_of_user_id."),
        500,
        { requestId },
      );
    }
    const role = (member as { role?: string } | null)?.role;
    if (!role || !roleAtLeast(role, MINIMUM_ON_BEHALF_ROLE)) {
      return fail(
        "forbidden",
        t("on_behalf_of_user_id must point to an active agent of this organization."),
        403,
        { requestId },
      );
    }

    // Both NAMES are read here on the server, so they can be stored on the row
    // with the authorship:
    const tokenId =
      actor.type === "api_token"
        ? actor.id
        : actor.type === "ai_agent"
          ? (actor.api_token_id ?? actor.id)
          : null;
    const [user, tokenRow] = await Promise.all([
      supabase.auth.admin.getUserById(parsedInput.on_behalf_of_user_id).catch(() => null),
      // The PostgREST builder is thenable, but its TYPE doesn't declare
      // `.catch` — wrapping has to happen outside. And it's decoration:
      Promise.resolve(
        supabase
          .from("api_tokens")
          .select("name")
          .eq("id", tokenId ?? "")
          .eq("organization_id", organizationId)
          .maybeSingle(),
      ).then(
        (r) => r,
        () => null,
      ),
    ]);
    onBehalf = {
      userId: parsedInput.on_behalf_of_user_id,
      userName: (user?.data.user?.user_metadata?.full_name as string | undefined) ?? null,
      tokenName: (tokenRow?.data as { name?: string } | null)?.name ?? null,
    };
  }

  /** The effect — the actual send, and the ONLY thing idempotency protects. */
  const send = async (): Promise<Message> => {
    // By token, this route is the same write path as MCP — and has the same
    // per-token and organization-aggregate ceiling (`lib/mcp/rate-limit.ts`, #1491). …
    if (authz.via === "token") {
      const tokenId = actor.type === "ai_agent" ? (actor.api_token_id ?? actor.id) : actor.id;
      const ceiling = await checkRateLimit(`messages:tok:${tokenId}`, TETO_DE_ESCRITA, JANELA_SEGUNDOS);
      if (!ceiling.allowed) {
        throw new ApiError(429, "rate_limited", { retry_after_seconds: JANELA_SEGUNDOS }, requestId, "Too many requests.");
      }

      const orgCeiling = await checkRateLimit(
        `messages:org:${organizationId}`,
        TETO_POR_ORGANIZACAO,
        JANELA_SEGUNDOS,
      );
      if (!orgCeiling.allowed) {
        throw new ApiError(
          429,
          "rate_limited",
          { retry_after_seconds: JANELA_SEGUNDOS },
          requestId,
          "Too many requests for organization.",
        );
      }
    }

    // Deliberately INSIDE the effect, and after the call ceiling:
    // - inside the effect:
    const conversationId =
      parsedInput.conversation_id ??
      (await conversationForPhone({
        organizationId,
        telefone: parsedInput.phone_number ?? "",
        requestId,
        t,
      }));

    // The handler receives the usual body — required `conversation_id`, without
    // `phone_number`. Resolution belongs at the route boundary;
    const { phone_number: _phone, ...bodyFields } = parsedInput;
    const normalizedInput: SendMessageInput = { ...bodyFields, conversation_id: conversationId };

    // Number anti-ban brake (spacing + daily ceiling), token only:
    // see the header of `lib/messaging/ritmo-do-envio-por-token.ts`.
    const pacing = authz.via === "token" ? await depsDoRitmo(createAdminClient()) : null;
    const securedSend: EnvioSegurado = pacing
      ? await segurarEnvioPorToken(pacing, {
          organizationId,
          conversationId: normalizedInput.conversation_id,
          requestId,
        })
      : null;

    const message = await sendMessageHandler(
      supabase,
      {
        organization_id: organizationId,
        actor,
        requestId,
        idioma,
        // Only gets here after scope and membership were validated above; the
        // handler refuses if `on_behalf_of_user_id` arrives without this ctx (#1613).
        ...(onBehalf ? { onBehalfOf: onBehalf } : {}),
      },
      normalizedInput,
    );
    // A human inbox reply assumes a free conversation — ONLY when the
    // company enabled "the conversation stays with whoever answered" (settings.routing …
    await assumirConversaAposEnvio({
      supabase,
      organizationId,
      actor,
      requestId,
      via: authz.via,
      conversationId: message.conversation_id,
      status: message.status,
    });
    if (pacing) await registrarEnvioPorToken(pacing, organizationId, securedSend, message.status);
    return message;
  };

  try {
    // Without a key, the usual path: send with no receipt — this is the case
    // that prevents the degenerate fix of "always require a key", which …
    const outcome: DesfechoIdempotente<Message> =
      key === null
        ? { tipo: "executou", resposta: await send(), status: 201 }
        : await comIdempotencia({
            db: supabase,
            organizationId,
            endpoint: ENDPOINT,
            chave: key,
            // The VALIDATED body defines the operation identity — and it's the body
            // that ARRIVED, not the normalized one:
            corpo: parsedInput,
            executar: async () => ({ resposta: await send(), status: 201 }),
          });

    if (outcome.tipo === "conflito") {
      return fail(
        "idempotency_conflict",
        t("This idempotency key has already been used with different content."),
        409,
        { requestId },
      );
    }
    // Same key, SAME body, first execution still in progress: the key is
    // reserved and the response doesn't exist yet.
    if (outcome.tipo === "em_curso") {
      return fail(
        "idempotency_in_progress",
        t("The same request is still in progress. Try again in a moment."),
        409,
        { requestId },
      );
    }

    // 201, not `desfecho.status`: this route's effect always ends in 201
    // (the accepted message) and that's the number the receipt stores — replay …
    return ok(outcome.resposta, { status: 201, requestId });
  } catch (err) {
    if (err instanceof ApiError) {
      const retryAfter = (err.details as { retry_after_seconds?: number } | undefined)
        ?.retry_after_seconds;
      return fail(err.code, err.message, err.status, {
        requestId,
        // `details` only came through on 429, and the window refusal (#1614) is a 422 that
        // PROMISES details: `use:
        ...(err.details !== undefined
          ? { details: err.details as Record<string, unknown> }
          : {}),
        ...(err.status === 429 && retryAfter
          ? {
              headers: { "Retry-After": String(retryAfter) },
            }
          : {}),
      });
    }
    throw err;
  }
}
