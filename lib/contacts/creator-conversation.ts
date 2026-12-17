import type { SupabaseClient } from "@supabase/supabase-js";

import type { Actor } from "@/lib/api/handlers/types";
import { selfOnly, type VisibilityMode } from "@/lib/auth/types";
import { takeOverConversationWithEffects } from "@/lib/inbox/take-over-conversation";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export function signupConversationOwner(actorLocal: Actor, mode: unknown): string | null {
  if (actorLocal.type !== "user") return null;
  if (actorLocal.role !== "agent") return null;
  if (!selfOnly(mode)) return null;
  return actorLocal.id;
}

export async function assignSignupConversationToCreator(
  supabase: SupabaseClient,
  p: {
    organizationId: string;
    conversationId: string;
    actor: Actor;
    requestId: string;
  },
): Promise<boolean> {
  if (p.actor.type !== "user" || p.actor.role !== "agent") return false;

  const modeLocal = await modeOfVisibility(p.organizationId, p.requestId);
  const actorLocal2 = p.actor;
  if (!signupConversationOwner(actorLocal2, modeLocal)) return false;

  try {
    const { conversation, error } = await takeOverConversationWithEffects(supabase, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      actor: actorLocal2,
      requestId: p.requestId,
    });
    if (error) throw error;
    return conversation !== null;
  } catch (errorLocal) {
    logger.warn("contato criado: a conversa não nasceu do criador (o contato já está gravado)", {
      organization_id: p.organizationId,
      conversation_id: p.conversationId,
      request_id: p.requestId,
      detail: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return false;
  }
}

async function modeOfVisibility(
  organizationId: string,
  requestId: string,
): Promise<VisibilityMode | undefined> {
  try {
    const { data, error } = await createAdminClient()
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) throw error;
    return (data?.settings as { visibility_mode?: VisibilityMode } | null)?.visibility_mode;
  } catch (errorLocal2) {
    logger.error("contato criado: leitura do modo de visibilidade falhou; a conversa segue sem dono", {
      organization_id: organizationId,
      request_id: requestId,
      detail: errorLocal2 instanceof Error ? errorLocal2.message : String(errorLocal2),
    });
    return undefined;
  }
}
