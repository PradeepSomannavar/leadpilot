import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/transfer — reassigns the conversation to
 * another agent. Decision G1-06d (spec 13 §5):
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { transferConversationSchema, validateRequest } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Conversation } from "@/lib/types/messaging";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const supabase = await createClient();

  // spec 13 §4: writes require agent+ (viewer is read-only).
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const user = authz.user;
  const orgId = authz.org.orgId; // trusted source (validated cookie), never the body

  let input;
  try {
    input = await validateRequest(transferConversationSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  // The destination must be an active agent+ member of the SAME org (the RLS on
  // user_organizations only shows an agent their own membership, hence the admin client).
  if (isServiceRoleConfigured()) {
    const admin = createAdminClient();
    const { data: member, error: memberError } = await admin
      .from("user_organizations")
      .select("role")
      .eq("organization_id", orgId)
      .eq("user_id", input.to_user_id)
      .is("revoked_at", null)
      .maybeSingle();
    if (memberError) {
      return fail("internal_error", memberError.message, 500, { requestId });
    }
    if (!member || member.role === "viewer") {
      return fail("unprocessable_entity", t("The destination isn't an agent in this organization."), 422, {
        requestId,
      });
    }
  }

  // #3642 (doc 237, 2-A): the number the conversation was on BEFORE the change,
  // so the audit records both old and new — the RPC only returns the row afterward.
  const { data: before } = await supabase
    .from("conversations")
    .select("channel_session_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  const previousNumber = (before as { channel_session_id: string | null } | null)?.channel_session_id;

  const { data, error } = await supabase.rpc("fn_conversation_assign", {
    p_organization_id: orgId,
    p_conversation_id: id,
    p_to_user_id: input.to_user_id,
    p_reason: "transfer",
    // Immediate (G1-06d): no optimistic lock — reassigns regardless of the current owner.
    p_enforce_expected: false,
  });

  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }
  const row = data?.[0];
  if (!row) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  const conversation = row as unknown as Conversation;

  // #4019: the contact's OPEN deal already followed the new owner INSIDE
  // `fn_conversation_assign`, in the same transaction as the conversation change (migration …
  await audit({
    action: "conversation.transferred",
    actorUserId: user.id,
    organizationId: conversation.organization_id,
    resourceType: "conversation",
    resourceId: conversation.id,
    requestId,
    metadata: {
      to_user_id: input.to_user_id,
      ...(input.reason ? { note: input.reason } : {}),
      // The number follows the salesperson (#3642): old and new, equal when the
      // conversation stayed where it was.
      ...(previousNumber !== undefined
        ? { numero_anterior: previousNumber, numero_novo: conversation.channel_session_id }
        : {}),
    },
  });

  // Notification to the destination (G1-06d): event on the bus; worker/Realtime consumes it.
  await supabase
    .rpc("emit_event", {
      p_event_type: "conversation.transferred",
      p_entity_kind: "conversation",
      p_entity_id: conversation.id,
      p_payload: { assigned_to_user_id: input.to_user_id, transferred_by: user.id },
      p_metadata: { request_id: requestId },
      p_organization_id: conversation.organization_id,
    })
    .then(({ error: emitError }) => {
      if (emitError) console.error("[conversation.transfer] emit_event failed", emitError.message);
    });

  // The note the person wrote when transferring reaches the SCREEN through here.
  const changedNumber =
    previousNumber !== undefined && previousNumber !== conversation.channel_session_id;
  const continuation = changedNumber
    ? `Continues through ${conversation.assigned_to_user_name?.trim() || "another agent"}'s number`
    : null;
  await registrarTrocaDeComando({
    supabase,
    organizationId: conversation.organization_id,
    conversationId: conversation.id,
    contactId: conversation.contact_id,
    tipo: "conversation_transferred",
    actor: { type: "user", id: user.id, role: authz.org.role },
    // Canonical text is translated on READ (`t(item.reason)`). See the
    // "persisted domain vocabulary" block in `lib/i18n/dicionario.ts`.
    motivo: [
      input.reason?.trim()
        ? `Transferred the conversation: ${input.reason.trim()}`
        : "Transferred the conversation to another agent",
      ...(continuation ? [continuation] : []),
    ].join(" · "),
    payload: {
      to_user_id: input.to_user_id,
      ...(continuation
        ? {
            numero_anterior: previousNumber,
            numero_novo: conversation.channel_session_id,
          }
        : {}),
    },
  });

  return ok(conversation, { requestId });
}

const previewSchema = z.object({ to_user_id: z.string().uuid() });

/**
 * GET /api/v1/conversations/[id]/transfer?to_user_id=<uuid> — the Transfer dialog's
 * notice (#3642, doc 237, choice 2-A):
 */
export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId; // trusted source (validated cookie), never the query

  const parsed = previewSchema.safeParse({ to_user_id: req.nextUrl.searchParams.get("to_user_id") });
  if (!parsed.success) {
    return fail("invalid_request", t("Invalid destination."), 400, { requestId });
  }

  // Whoever asks must be able to see the conversation: the read goes through the
  // SESSION client, with the usual RLS. Only then does the admin client answer the rule.
  const supabase = await createClient();
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  if (!isServiceRoleConfigured()) return ok({ numero: null, negocio: null }, { requestId });

  // #4312: the OPEN deal preview — whether it follows the transfer and, if it
  // does not, who keeps it.
  const { data: dealPreview, error: dealError } = await supabase.rpc(
    "fn_previa_do_negocio_na_transferencia",
    {
      p_organization_id: orgId,
      p_conversation_id: id,
      p_to_user_id: parsed.data.to_user_id,
    },
  );
  if (dealError) return fail("internal_error", dealError.message, 500, { requestId });
  const dealRow = (
    dealPreview as Array<{ tem_negocio: boolean; leva: boolean; dono_user_id: string | null }> | null
  )?.[0];
  // `null` when the contact does not have exactly one open deal (zero, or more
  // than one — which the transfer also leaves alone):
  const deal =
    dealRow?.tem_negocio === true
      ? { leva: dealRow.leva, dono_user_id: dealRow.dono_user_id }
      : null;

  const admin = createAdminClient();
  const { data: numberId, error: numberError } = await admin.rpc("fn_numero_da_transferencia", {
    p_organization_id: orgId,
    p_conversation_id: id,
    p_to_user_id: parsed.data.to_user_id,
  });
  if (numberError) return fail("internal_error", numberError.message, 500, { requestId });
  if (!numberId) return ok({ numero: null, negocio: deal }, { requestId });

  const { data: session, error: sessionError } = await admin
    .from("channel_sessions")
    .select("id, display_name, phone_number")
    .eq("organization_id", orgId)
    .eq("id", numberId as string)
    .maybeSingle();
  if (sessionError) return fail("internal_error", sessionError.message, 500, { requestId });

  const sessionRow = session as { id: string; display_name: string | null; phone_number: string | null } | null;
  return ok(
    {
      numero: {
        channel_session_id: numberId as string,
        display_name: sessionRow?.display_name ?? null,
        phone_number: sessionRow?.phone_number ?? null,
      },
      negocio: deal,
    },
    { requestId },
  );
}
