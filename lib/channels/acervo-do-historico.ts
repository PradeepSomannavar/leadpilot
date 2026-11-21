import type { SupabaseClient } from "@supabase/supabase-js";

import { getWahaClient } from "@/lib/waha/client";

/** A OPÇÃO POR CONEXÃO DA #999 — guardar o acervo do histórico do número. */
export const GUARDAR_HISTORICO = "guardar_historico";

/** `true` só com `true` explícito: a chave ausente é a decisão de não ligar. */
export function lerGuardarHistorico(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return false;
  return (metadata as Record<string, unknown>)[GUARDAR_HISTORICO] === true;
}

/** Leitura da opção para a tela. `null` = não achei a conexão (ou está arquivada). */
export async function lerAcervoDoCanal(
  db: SupabaseClient,
  organizationId: string,
  canalId: string,
): Promise<boolean | null> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("metadata")
    .eq("organization_id", organizationId)
    .eq("id", canalId)
    .is("archived_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return lerGuardarHistorico(data.metadata);
}

/**
 * Grava a opção e já tenta aplicá-la na sessão que existe. Num número já
 * pareado, ligar guarda daqui em diante (ver o cabeçalho).
 */
export async function salvarAcervoDoCanal(
  db: SupabaseClient,
  organizationId: string,
  canalId: string,
  guardar: boolean,
): Promise<{ guardar_historico: boolean; aplicado: boolean } | null> {
  const { data, error } = await db
    .from("channel_sessions")
    .select("metadata, waha_session_name")
    .eq("organization_id", organizationId)
    .eq("id", canalId)
    .is("archived_at", null)
    .maybeSingle();
  if (error || !data) return null;
  const metadata = { ...((data.metadata ?? {}) as Record<string, unknown>), [GUARDAR_HISTORICO]: guardar };
  const { error: erroAoGravar } = await db
    .from("channel_sessions")
    .update({ metadata })
    .eq("organization_id", organizationId)
    .eq("id", canalId)
    .select("id")
    .maybeSingle();
  if (erroAoGravar) return null;
  const nome = (data as { waha_session_name?: string | null }).waha_session_name;
  const cliente = getWahaClient();
  const aplicado = Boolean(cliente && nome && (await cliente.convergirConfigDaSessao(nome, { guardarHistorico: guardar })));
  return { guardar_historico: guardar, aplicado };
}
