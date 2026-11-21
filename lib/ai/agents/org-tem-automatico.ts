/** "ESTA ORG TEM ATENDIMENTO AUTOMÁTICO DE PÉ?" — uma pergunta, um lugar. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { agenteAtende } from "@/lib/ai/agents/no-ar";

export async function orgTemAutomatico(
  supabase: Pick<SupabaseClient, "from">,
  organizationId: string,
): Promise<boolean | undefined> {
  // As mesmas quatro colunas de `/api/v1/ai/automatico-ativo` — a régua olha
  // linha a linha, e uma contagem no banco não sabe respondê-la sem duplicar …
  const { data, error } = await supabase
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", organizationId)
    .is("archived_at", null);

  if (error) return undefined;
  return (data ?? []).some(agenteAtende);
}
