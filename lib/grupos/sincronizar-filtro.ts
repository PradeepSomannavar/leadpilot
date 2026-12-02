import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export async function sincronizarRecebimentoDeGrupos(
  admin: SupabaseClient,
  applyFilter: ((sessionRef: string, receive: boolean) => Promise<boolean>) | undefined,
  e: { organizationId: string; channelSessionId: string; sessionRef: string },
): Promise<"sincronizado" | "nao_confirmado" | "sem_transporte" | "sem_leitura"> {
  if (typeof applyFilter !== "function") return "sem_transporte";
  let receiveLocal: boolean;
  try {
    const { count, error } = await admin
      .from("channel_session_groups")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", e.organizationId)
      .eq("channel_session_id", e.channelSessionId)
      .eq("enabled", true);
    if (error || typeof count !== "number") return "sem_leitura";
    receiveLocal = count > 0;
  } catch {
    return "sem_leitura";
  }
  try {
    if (await applyFilter(e.sessionRef, receiveLocal)) return "sincronizado";
  } catch (err) {
    logger.warn("grupos: falha ao ressincronizar o filtro de grupos na (re)conexão", {
      organizationId: e.organizationId,
      channelSessionId: e.channelSessionId,
      causa: err instanceof Error ? err.message : String(err),
    });
    return "nao_confirmado";
  }
  logger.warn("grupos: o canal não confirmou o filtro de grupos na (re)conexão", {
    organizationId: e.organizationId,
    channelSessionId: e.channelSessionId,
    receber: receiveLocal,
  });
  return "nao_confirmado";
}
