import type { SupabaseClient } from "@supabase/supabase-js";

import { PROVIDER_WHERE_NUMBER_IS_CONNECTION } from "@/lib/channels/capabilities";

export interface OrganizationUsage {
  assentos: number;
  canais: number;
}
export interface PlanLimits {
  max_assentos: number | null;
  max_canais: number | null;
}
export type Overage = Partial<Record<"assentos" | "canais", number>>;

export function planOverage(usage: OrganizationUsage, plan: PlanLimits): Overage {
  const excess: Overage = {};
  if (plan.max_assentos !== null && usage.assentos > plan.max_assentos) excess.assentos = usage.assentos - plan.max_assentos;
  if (plan.max_canais !== null && usage.canais > plan.max_canais) excess.canais = usage.canais - plan.max_canais;
  return excess;
}

export async function readOrganizationUsage(db: SupabaseClient, orgId: string): Promise<OrganizationUsage | null> {
  const [members, channels] = await Promise.all([
    db
      .from("user_organizations")
      .select("user_id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("revoked_at", null)
      .eq("provisional_until_handover", false),
    db
      .from("channel_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .neq("provider", "wacalls")
      .or(`provider.neq.${PROVIDER_WHERE_NUMBER_IS_CONNECTION},phone_number.not.is.null,status.not.in.(FAILED,STOPPED)`),
  ]);
  if (members.error || channels.error) return null;
  return { assentos: members.count ?? 0, canais: channels.count ?? 0 };
}
