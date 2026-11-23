import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/ia-com-dono — enables/disables "AI with the
 * owner" mode for this conversation (#3967, slice 1).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import {
  CHAVE_DA_IA_COM_DONO,
  metadataComModoIaComDono,
} from "@/lib/ai/elegibilidade/ia-com-dono";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Conversation } from "@/lib/types/messaging";

export const dynamic = "force-dynamic";

/** Same literal as handoff and `pause-ai`: `> now()` is always true. */
const DURABLE_SILENCE = "infinity";

const requestBodySchema = z.object({ ligado: z.boolean() });

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = requestBodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 400, { requestId });
  }
  const { ligado: enabled } = parsed.data;

  const supabase = await createClient();

  // Use the REQUEST client, never admin: the `conversations_select` policy
  // applies `visibility_mode`.
  const { data: conversationData, error: conversationError } = await supabase
    .from("conversations")
    .select(
      "id, contact_id, status, assigned_to_user_id, assignee_kind, bot_silenced_until, metadata, contacts:contact_id(force_human, ai_opt_out, is_blocked)",
    )
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", conversationError.message, 500, { requestId });
  if (!conversationData) return fail("not_found", t("Conversation not found."), 404, { requestId });

  type ContactEmbed = { force_human: boolean | null; ai_opt_out: boolean | null; is_blocked: boolean | null };
  const conversation = conversationData as unknown as {
    id: string;
    contact_id: string | null;
    status: string;
    assigned_to_user_id: string | null;
    assignee_kind: string | null;
    bot_silenced_until: string | null;
    metadata: unknown;
    contacts: ContactEmbed | null;
  };

  // A closed conversation has no service, automated or human.
  if (conversation.status === "closed" || conversation.status === "archived") {
    return fail(
      "state_conflict",
      t("This conversation is closed — there is no automated attendance to turn on or off."),
      409,
      { requestId },
    );
  }

  if (enabled) {
    // Without an owner, there is nothing to preserve: this mode exists to keep the owner assigned.
    if (conversation.assigned_to_user_id === null) {
      return fail(
        "state_conflict",
        t("This conversation has no agent — take the conversation before turning on the AI with the owner."),
        409,
        { requestId },
      );
    }
    // Same ownership rule as `reactivate-bot` (#3436): enabling AI on another
    // agent's conversation is a decision for that agent or a manager and above. …
    if (
      conversation.assigned_to_user_id !== user.id &&
      !roleAtLeast(org.role, "manager")
    ) {
      return fail(
        "forbidden",
        t("This conversation belongs to another agent. Ask a manager or take over the conversation."),
        403,
        { requestId },
      );
    }
    // This mode does not bypass the CONTACT lock (see the header). Rejecting is
    // more honest than accepting while `force_human`/`ai_opt_out` keeps AI silent.
    if (conversation.contacts?.force_human === true) {
      return fail("state_conflict", t("The contact is marked as human-required."), 409, {
        requestId,
      });
    }
    if (conversation.contacts?.ai_opt_out === true) {
      return fail("state_conflict", t("The contact asked not to talk to the AI."), 409, {
        requestId,
      });
    }
    if (conversation.contacts?.is_blocked === true) {
      return fail("state_conflict", t("The contact is blocked."), 409, { requestId });
    }
  }

  const metadata = metadataComModoIaComDono(conversation.metadata, enabled);

  // This UPDATE is the COMPLETE list of what the mode writes. No owner, queue,
  // or counters:
  const { data: updatedConversation, error: updateError } = await supabase
    .from("conversations")
    .update({
      metadata,
      bot_silenced_until: enabled ? null : DURABLE_SILENCE,
    })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select(
      "id, contact_id, organization_id, status, assigned_to_user_id, assignee_kind, bot_silenced_until, metadata",
    )
    .maybeSingle();
  if (updateError) return fail("internal_error", updateError.message, 500, { requestId });
  if (!updatedConversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const updated = updatedConversation as unknown as Conversation;

  await audit({
    action: enabled ? "conversation.ai_with_owner_enabled" : "conversation.ai_with_owner_disabled",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: {
      [CHAVE_DA_IA_COM_DONO]: enabled,
      dono: conversation.assigned_to_user_id,
    },
  });

  // Log: `audit()` only. This mode does NOT transfer control — nobody joins,
  // leaves, or changes ownership — so it does not create a `crm_lead_activities` entry alongside …
  return ok(
    {
      [CHAVE_DA_IA_COM_DONO]: enabled,
      dono_preservado: conversation.assigned_to_user_id,
      conversation: updated,
    },
    { requestId },
  );
}
