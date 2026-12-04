import type { SupabaseClient } from "@supabase/supabase-js";

import { botoesDoModelo } from "@/lib/messaging/botoes-do-modelo";

import { linhaDoEspelho, type ChaveDaDefinicao } from "./linha-do-espelho";

export async function botoesDaDefinicao(db: SupabaseClient, key: ChaveDaDefinicao): Promise<string[]> {
  if (!key.name || !key.language) return [];
  try {
    const { data, error } = await linhaDoEspelho<{ components: unknown }>(db, "components", key);
    if (error || !data) return [];
    return botoesDoModelo(data.components);
  } catch {
    return [];
  }
}
