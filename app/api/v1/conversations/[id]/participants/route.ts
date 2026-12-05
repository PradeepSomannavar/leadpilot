import { requireSupportWrite } from "@/lib/impersonate/support";
/** /api/v1/conversations/[id]/participants — collaborative service (#2542). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit, isServiceRoleConfigured } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { ApiError } from "@/lib/api/types";
import { requireRole, apiActiveOrganization } from "@/lib/auth/require-role";
import { loadAuthUser } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import {
  convidarParticipanteSchema,
  removerParticipanteSchema,
  validateRequest,
} from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

/**
 * The conversation columns used for authorization, and ONLY those columns.
 * `assigned_to_user_id` is the owner — the "conversation owner" rule;
 */
const CONVERSATION_COLUMNS = "id, organization_id, contact_id, assigned_to_user_id, contacts:contact_id(is_personal)";

function isPersonalConversation(conversation: unknown): boolean {
  return (conversation as { contacts?: { is_personal?: boolean } | null }).contacts?.is_personal === true;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  // No `requireRole` here: it audits denials, and list access is not decided
  // by role — RLS on `conversations` makes that decision (see header).
  const user = await loadAuthUser();
  if (!user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const t = (text: string) => translate(text, user.idioma);
  const activeOrganization = await apiActiveOrganization(user, requestId);
  if (!activeOrganization.ok) return activeOrganization.response;
  const orgId = activeOrganization.org?.orgId;
  if (!orgId) {
    return fail("no_active_org", t("No active organization."), 403, { requestId });
  }
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  // "Anyone who can see the conversation can see its participants": read the
  // conversation with the SESSION client under the SAME RLS as `GET /conversations/[id]` (`fn_can_view_conversation` …
  const supabase = await createClient();
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversation || isPersonalConversation(conversation)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data: participants, error } = await admin
    .from("conversation_participants")
    .select("id, user_id, invited_by, joined_at")
    .eq("organization_id", orgId)
    .eq("conversation_id", id)
    .is("left_at", null)
    .order("joined_at", { ascending: true });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ participantes: participants ?? [] }, { requestId });
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const user = authz.user;
  const orgId = authz.org.orgId;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let input;
  try {
    input = await validateRequest(convidarParticipanteSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  const { data: conversation, error: conversationError } = await admin
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversation || isPersonalConversation(conversation)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // The conversation OWNER or a manager can invite. The second `requireRole`
  // call is the canonical "manager or above" check — do not compare ranks here.
  if (conversation.assigned_to_user_id !== user.id) {
    const managerAuth = await requireRole("manager", { requestId, resource: "conversations" });
    if (!managerAuth.ok) {
      return fail(
        "forbidden_role",
        t("Only the conversation owner or a manager can invite colleagues."),
        403,
        { requestId },
      );
    }
  }

  // The invitee must be an active `agent`+ member of the SAME organization.
  const { data: member, error: memberError } = await admin
    .from("user_organizations")
    .select("role")
    .eq("organization_id", orgId)
    .eq("user_id", input.user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (memberError) return fail("internal_error", memberError.message, 500, { requestId });
  if (!member || member.role === "viewer") {
    return fail("unprocessable_entity", t("The destination isn't an agent in this organization."), 422, {
      requestId,
    });
  }

  // `upsert` on the unique (conversation_id, user_id) link: rejoining CLEARS
  // `left_at` instead of creating a second row. Does NOT touch `conversations`.
  const { data, error } = await admin
    .from("conversation_participants")
    .upsert(
      {
        organization_id: orgId,
        conversation_id: id,
        user_id: input.user_id,
        invited_by: user.id,
        joined_at: new Date().toISOString(),
        left_at: null,
      },
      { onConflict: "conversation_id,user_id" },
    )
    .select("id, user_id, invited_by, joined_at, left_at")
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "conversation.invited",
    actorUserId: user.id,
    organizationId: orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { participant_user_id: input.user_id },
  });

  return ok({ participante: data }, { requestId, status: 201 });
}

export async function DELETE(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const user = authz.user;
  const orgId = authz.org.orgId;
  if (!z.uuid().safeParse(id).success) return fail("not_found", t("Conversation not found."), 404, { requestId });

  let input;
  try {
    input = await validateRequest(removerParticipanteSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  if (!isServiceRoleConfigured()) {
    return fail("internal_error", t("Service unavailable right now."), 503, { requestId });
  }
  const admin = createAdminClient();

  const { data: conversation, error: conversationError } = await admin
    .from("conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversation || isPersonalConversation(conversation)) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // Leaving is for the participant; REMOVING a colleague is for the owner or
  // a manager. The body `user_id` determines which case applies.
  const isSelfRemoval = input.user_id === user.id;
  if (!isSelfRemoval && conversation.assigned_to_user_id !== user.id) {
    const managerAuth = await requireRole("manager", { requestId, resource: "conversations" });
    if (!managerAuth.ok) {
      return fail(
        "forbidden_role",
        t("Only the conversation owner or a manager can remove participants."),
        403,
        { requestId },
      );
    }
  }

  // Soft delete: `left_at` removes ACCESS (`exists` in the conversation policy
  // filters for `left_at is null`) without erasing the participation history.
  const { data: endedParticipants, error } = await admin
    .from("conversation_participants")
    .update({ left_at: new Date().toISOString() })
    .eq("organization_id", orgId)
    .eq("conversation_id", id)
    .eq("user_id", input.user_id)
    .is("left_at", null)
    .select("id");
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const removedCount = endedParticipants?.length ?? 0;
  if (removedCount > 0) {
    await audit({
      action: "conversation.participant_removed",
      actorUserId: user.id,
      organizationId: orgId,
      resourceType: "conversation",
      resourceId: id,
      requestId,
      metadata: { participant_user_id: input.user_id, saiu_sozinho: isSelfRemoval },
    });
  }

  return ok({ removidos: removedCount }, { requestId });
}
