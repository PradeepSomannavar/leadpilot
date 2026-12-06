import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

type Read = PromiseLike<{ data: unknown[] | null; error: unknown }>;

async function hasRow(
  read: () => Read,
  source: string,
  organizationId: string,
): Promise<boolean> {
  try {
    const { data, error } = await read();
    if (error) {
      logger.warn("telefonia em uso: leitura recusada — a fonte não conta", {
        organization_id: organizationId,
        fonte: source,
        detalhe: (error as { message?: string }).message,
      });
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (errorLocal) {
    logger.warn("telefonia em uso: leitura falhou — a fonte não conta", {
      organization_id: organizationId,
      fonte: source,
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return false;
  }
}

export async function isTelephonyInUse(db: SupabaseClient, organizationId: string): Promise<boolean> {
  if ((process.env.VOIP_TRUNK_ENDPOINT ?? "").trim() !== "") return true;
  const sources = await Promise.all([
    hasRow(
      () =>
        db
          .from("voip_trunk_settings")
          .select("organization_id")
          .eq("organization_id", organizationId)
          .limit(1),
      "trunk saved",
      organizationId,
    ),
    hasRow(
      () =>
        db
          .from("phone_numbers")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("is_active", true)
          .limit(1),
      "active number",
      organizationId,
    ),
    hasRow(
      () =>
        db
          .from("voice_calls")
          .select("id")
          .eq("organization_id", organizationId)
          .eq("provider", "sip")
          .limit(1),
      "SIP call registered",
      organizationId,
    ),
  ]);
  return sources.some(Boolean);
}
