import type { SupabaseClient } from "@supabase/supabase-js";

import { channelSupportsBroadcast } from "./capabilities";
import type { BroadcastScope, BroadcastOps } from "./broadcast-types";
import { partnerBroadcast } from "./zernio/broadcast";

export * from "./broadcast-types";

export async function connectionBroadcast(
  admin: SupabaseClient,
  scope: BroadcastScope,
): Promise<BroadcastOps | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("provider")
    .eq("organization_id", scope.organizationId)
    .eq("id", scope.channelSessionId)
    .maybeSingle();
  const provider = (data as { provider?: string | null } | null)?.provider ?? null;
  if (!channelSupportsBroadcast(provider)) return null;
  return partnerBroadcast(admin, scope);
}
