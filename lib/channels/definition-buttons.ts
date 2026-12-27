import type { SupabaseClient } from "@supabase/supabase-js";

import { templateButtons } from "@/lib/messaging/template-buttons";

import { mirrorRow, type DefinitionKey } from "./espelho-row";

export async function definitionButtons(db: SupabaseClient, key: DefinitionKey): Promise<string[]> {
  if (!key.name || !key.language) return [];
  try {
    const { data, error } = await mirrorRow<{ components: unknown }>(db, "components", key);
    if (error || !data) return [];
    return templateButtons(data.components);
  } catch {
    return [];
  }
}
