import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { translate } from "@/lib/i18n/dicionario";


export async function requireConversationControl(
  supabase: SupabaseClient,
  ctx: HandlerCtx,
  conversation: { assigned_to_user_id: string | null },
): Promise<void> {
  if (ctx.actor.type !== "user" || conversation.assigned_to_user_id === ctx.actor.id) return;
  const { data, error } = await supabase.rpc("fn_can_view_conversation", {
    p_org: ctx.organization_id,
    p_assigned_to_user_id: conversation.assigned_to_user_id,
  });
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  if (data !== true) throw new ApiError(403, "forbidden", undefined, ctx.requestId,
    translate("The invitation allows replies without changing the owner or closing the conversation.", ctx.idioma ?? "en"));
}
