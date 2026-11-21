/**
 * A TELEFONIA ESTÁ EM USO NESTA ORGANIZAÇÃO? — o sinal que o item de menu precisa
 * (issue #1290).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

type Leitura = PromiseLike<{ data: unknown[] | null; error: unknown }>;

// A consulta é MONTADA dentro do try: um cliente que não tenha `limit` (ou que
// lance ao encadear) derruba só esta fonte, nunca o sinal inteiro.
async function temLinha(
  leitura: () => Leitura,
  fonte: string,
  organizationId: string,
): Promise<boolean> {
  try {
    const { data, error } = await leitura();
    if (error) {
      logger.warn("telefonia em uso: leitura recusada — a fonte não conta", {
        organization_id: organizationId,
        fonte,
        detalhe: (error as { message?: string }).message,
      });
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (erro) {
    logger.warn("telefonia em uso: leitura falhou — a fonte não conta", {
      organization_id: organizationId,
      fonte,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return false;
  }
}

export async function telefoniaEmUso(db: SupabaseClient, organizationId: string): Promise<boolean> {
  if ((process.env.VOIP_TRUNK_ENDPOINT ?? "").trim() !== "") return true;
  const fontes = await Promise.all([
    temLinha(
      () =>
        db
          .from("voip_trunk_settings")
          .select("organization_id")
          .eq("organization_id", organizationId)
          .limit(1),
      "trunk saved",
      organizationId,
    ),
    temLinha(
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
    temLinha(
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
  return fontes.some(Boolean);
}
