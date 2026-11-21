/** Canal DESATIVADO pelo operador — `channel_sessions.metadata.disabled`. */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Chave em `channel_sessions.metadata` que desliga o canal. */
export const DISABLED_KEY = "disabled";

/** O metadata cru (jsonb) diz que o canal está desativado? */
export function canalDesativado(metadata: unknown): boolean {
  if (metadata === null || typeof metadata !== "object") return false;
  return (metadata as Record<string, unknown>)[DISABLED_KEY] === true;
}

/** O EVENTO veio de um canal DESATIVADO? (#2329) */
export async function canalDoEventoDesativado(
  db: SupabaseClient,
  organizationId: string,
  payload: unknown,
): Promise<boolean> {
  const canal = canalDoPayload(payload);
  if (canal === null) return false;
  try {
    const { data } = await db.from("channel_sessions").select("metadata")
      .eq("organization_id", organizationId)
      .eq("id", canal)
      .maybeSingle();
    const linha = data as { metadata?: unknown } | null;
    // Linha ausente (canal de outra org, canal apagado) = não desativado: o
    // mesmo "leitura estrita" de `canalDesativado`, sem inventar estado.
    return canalDesativado(linha?.metadata);
  } catch {
    return false;
  }
}

/** `channel_session_id` do payload — só string não vazia vale como canal. */
function canalDoPayload(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") return null;
  const canal = (payload as Record<string, unknown>).channel_session_id;
  return typeof canal === "string" && canal !== "" ? canal : null;
}

/** Ids dos canais desativados da org — para excluir da inbox (lista + badges). */
export async function idsDosCanaisDesativados(
  db: SupabaseClient,
  organizationId: string,
): Promise<string[]> {
  try {
    const { data } = await db.from("channel_sessions").select("id")
      .eq("organization_id", organizationId)
      .filter("metadata->>disabled", "eq", "true");
    if (!Array.isArray(data)) return [];
    return data.map((r: { id: string }) => r.id);
  } catch {
    return [];
  }
}
