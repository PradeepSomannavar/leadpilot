/** O percentual de comissão que vale AGORA para um item que vai entrar numa comanda. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { percentualDaComissao } from "./comanda";

export async function percentualDoItem(
  supabase: SupabaseClient,
  organizationId: string,
  alvo: { attendantUserId: string | null; eventTypeId: string | null },
): Promise<number> {
  if (!alvo.attendantUserId && !alvo.eventTypeId) return 0;

  const { data } = await supabase
    .from("commission_rules")
    .select("attendant_user_id, event_type_id, percent")
    .eq("organization_id", organizationId)
    .eq("is_active", true);

  return percentualDaComissao(data ?? [], alvo);
}
