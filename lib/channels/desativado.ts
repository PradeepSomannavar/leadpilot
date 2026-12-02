import type { SupabaseClient } from "@supabase/supabase-js";

export const DISABLED_KEY = "disabled";

export function canalDesativado(metadata: unknown): boolean {
  if (metadata === null || typeof metadata !== "object") return false;
  return (metadata as Record<string, unknown>)[DISABLED_KEY] === true;
}

export async function canalDoEventoDesativado(
  db: SupabaseClient,
  organizationId: string,
  payload: unknown,
): Promise<boolean> {
  const channel = channelOfPayload(payload);
  if (channel === null) return false;
  try {
    const { data } = await db.from("channel_sessions").select("metadata")
      .eq("organization_id", organizationId)
      .eq("id", channel)
      .maybeSingle();
    const row = data as { metadata?: unknown } | null;
    return canalDesativado(row?.metadata);
  } catch {
    return false;
  }
}

function channelOfPayload(payload: unknown): string | null {
  if (payload === null || typeof payload !== "object") return null;
  const channelLocal = (payload as Record<string, unknown>).channel_session_id;
  return typeof channelLocal === "string" && channelLocal !== "" ? channelLocal : null;
}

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
