
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { recordControlChange } from "@/lib/inbox/atividade-de-comando";
import { shouldKeepConversationWithHandlingAgent } from "@/lib/schemas/routing";

export interface TakeOverConversationAfterSendParams {
  supabase: SupabaseClient;
  organizationId: string;
  actor: Actor;
  requestId: string;

  via: "session" | "token";

  conversationId: string | null | undefined;

  status: string;
}


export async function takeOverConversationAfterSend(
  p: TakeOverConversationAfterSendParams,
): Promise<void> {
  if (p.via !== "session" || p.actor.type !== "user" || p.status === "failed") return;
  if (!p.conversationId) return;

  try {
    const { data: org, error: orgError } = await p.supabase
      .from("organizations")
      .select("settings")
      .eq("id", p.organizationId)
      .maybeSingle();
    if (orgError) throw orgError;
    if (!shouldKeepConversationWithHandlingAgent(org?.settings)) return;

    const { data: claimed, error: claimError } = await p.supabase.rpc("fn_conversation_assign", {
      p_organization_id: p.organizationId,
      p_conversation_id: p.conversationId,
      p_to_user_id: p.actor.id,
      p_reason: "claim",
      p_enforce_expected: true,
    });
    if (claimError) throw claimError;
    if (!claimed?.[0]) return;

    await audit({
      action: "conversation.claimed",
      actorUserId: p.actor.id,
      organizationId: p.organizationId,
      resourceType: "conversation",
      resourceId: p.conversationId,
      requestId: p.requestId,
    });


    await recordControlChange({
      supabase: p.supabase,
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      contactId: (claimed[0] as { contact_id: string | null }).contact_id,
      tipo: "conversation_claimed",
      actor: p.actor,
      motivo: "Took over support for this conversation",
    });

    const { error: emitErr } = await p.supabase.rpc("emit_event", {
      p_event_type: "conversation.claimed",
      p_entity_kind: "conversation",
      p_entity_id: p.conversationId,
      p_payload: { assigned_to_user_id: p.actor.id },
      p_metadata: { request_id: p.requestId },
      p_organization_id: p.organizationId,
    });
    if (emitErr) console.error("[inbox.assumir] emit_event failed", emitErr.message);
  } catch (claimError) {
    console.error("[inbox.assumir] claim after reply failed", claimError);
  }
}
