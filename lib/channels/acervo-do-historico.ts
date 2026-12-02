import type { SupabaseClient } from "@supabase/supabase-js";

import { getWahaClient } from "@/lib/waha/client";

export const GUARDAR_HISTORICO = "guardar_historico";

export function lerGuardarHistorico(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>)[GUARDAR_HISTORICO] === true;
}

export async function lerAcervoDoCanal(
  db: SupabaseClient,
  organizationId: string,
  channelId: string,
): Promise<boolean | null> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("metadata")
    .eq("organization_id", organizationId)
    .eq("id", channelId)
    .is("archived_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return lerGuardarHistorico(data.metadata);
}

export async function salvarAcervoDoCanal(
  db: SupabaseClient,
  organizationId: string,
  channelIdLocal: string,
  store: boolean,
): Promise<{ guardar_historico: boolean; aplicado: boolean } | null> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("metadata, waha_session_name")
    .eq("organization_id", organizationId)
    .eq("id", channelIdLocal)
    .is("archived_at", null)
    .maybeSingle();
  if (error || !data) return null;
  const metadata = { ...((data.metadata ?? {}) as Record<string, unknown>), [GUARDAR_HISTORICO]: store };
  const { error: errorOnSave } = await db
    .from("channel_sessions")
    .update({ metadata })
    .eq("organization_id", organizationId)
    .eq("id", channelIdLocal)
    .select("id")
    .maybeSingle();
  if (errorOnSave) return null;
  const name = (data as { waha_session_name?: string | null }).waha_session_name;
  const customer = getWahaClient();
  const applied = Boolean(customer && name && (await customer.convergirConfigDaSessao(name, { guardarHistorico: store })));
  return { guardar_historico: store, aplicado: applied };
}
