
import type { SupabaseClient } from "@supabase/supabase-js";

import { percentualDaComissao } from "./comanda";

export async function percentualDoItem(
  supabase: SupabaseClient,
  organizationId: string,
  target: { attendantUserId: string | null; eventTypeId: string | null },
): Promise<number> {
  if (!target.attendantUserId && !target.eventTypeId) return 0;

  const { data } = await supabase
    .from("commission_rules")
    .select("attendant_user_id, event_type_id, percent")
    .eq("organization_id", organizationId)
    .eq("is_active", true);

  return percentualDaComissao(data ?? [], target);
}
