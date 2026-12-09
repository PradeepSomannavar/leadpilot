import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/[id]/reactivate-bot */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { returnCustomerServiceToAgent } from "@/lib/escalation/retomada";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const supabase = await createClient();

  // #3436 — when a conversation has an owner other than the requester, it can
  // only be handed back by a `manager` or above (or by someone who takes it over first):
  const { data: conversationOwner, error: ownerError } = await supabase
    .from("conversations")
    .select("assigned_to_user_id")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (ownerError) {
    return fail("internal_error", t("Error validating conversation."), 500, { requestId });
  }
  if (!conversationOwner) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }
  const ownerId =
    (conversationOwner as { assigned_to_user_id: string | null } | null)?.assigned_to_user_id ?? null;
  if (ownerId !== null && ownerId !== authUser.id && !roleAtLeast(activeOrg.role, "manager")) {
    // Do not change the silence, owner, or contact authorization:
    return fail(
      "forbidden",
      t("This conversation belongs to another agent. Ask a manager or take over the conversation."),
      403,
      { requestId },
    );
  }

  const result = await returnCustomerServiceToAgent(
    {
      supabase,
      organizationId: activeOrg.orgId,
      actor: { type: "user", id: authUser.id, role: activeOrg.role },
      requestId,
    },
    { conversationId: id, expectedAssignee: ownerId },
  );

  if (!result.ok) {
    if (result.erro === "conversation_not_found") {
      return fail("not_found", t("Conversation not found."), 404, { requestId });
    }
    if (result.erro === "assignment_conflict") {
      return fail(
        "state_conflict",
        t("Someone just took over this conversation — reload and try again."),
        409,
        { requestId },
      );
    }
    // #2379: the permanent marker rejected the request BEFORE any write —
    // nothing was handed back, so the generic message below ("Support handed back…") …
    if (result.erro === "contato_sempre_humano") {
      return fail(
        "state_conflict",
        t("This contact is marked as always human support. For the AI to handle it again, remove the mark on the contact's profile."),
        409,
        { requestId },
      );
    }
    if (result.erro === "contact_state_unreadable") {
      return fail(
        "internal_error",
        t("Could not check this conversation's contact — nothing was changed. Try again."),
        500,
        { requestId },
      );
    }
    // The handback itself succeeded; the signal to resume a paused follow-up
    // failed. Retrying is safe (the operation is idempotent).
    return fail(
      "internal_error",
      t("Support handed back, but the signal to resume follow-up failed — try again."),
      500,
      { requestId },
    );
  }

  return ok(
    {
      reactivated: true,
      // Include what the person did so the caller can show that the agent did
      // not return without context.
      continuidade: {
        houve_atendimento_humano: result.continuidade.houveAtendimentoHumano,
        resumo: result.continuidade.resumo,
        decisoes: result.continuidade.decisoes.length,
        notas: result.continuidade.notas.length,
      },
    },
    { requestId },
  );
}
