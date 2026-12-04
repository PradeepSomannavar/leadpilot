import type { SupabaseClient } from "@supabase/supabase-js";

import { botoesDoModelo } from "@/lib/messaging/botoes-do-modelo";

import { mirrorRow, type DefinitionKey } from "./linha-do-espelho";

export async function definitionButtons(db: SupabaseClient, key: DefinitionKey): Promise<string[]> {
  if (!key.name || !key.language) return [];
  try {
    const { data, error } = await mirrorRow<{ components: unknown }>(db, "components", key);
    if (error || !data) return [];
    return botoesDoModelo(data.components);
  } catch {
    return [];
  }
}
