/** "ESTA ORG DEIXOU O PASSO `ai_decide` LIGADO?" — uma pergunta, um lugar (#2367). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/** Chave de `organizations.settings` — um namespace por assunto, como `conversions`. */
export const CHAVE_DAS_AUTOMACOES = "automacoes";

/** O padrão escrito (issue #2367): ligado, para não quebrar regra já gravada. */
export const AI_DECIDE_PADRAO = true;

export async function aiDecideLigado(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<boolean | undefined> {
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();

    if (error) {
      logger.warn("ai_decide: não deu para ler o interruptor da empresa — o passo não decide agora", {
        organizationId,
        detalhe: error.message,
      });
      return undefined;
    }

    const settings = (data as { settings?: unknown } | null)?.settings;
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return AI_DECIDE_PADRAO;
    const automacoes = (settings as Record<string, unknown>)[CHAVE_DAS_AUTOMACOES];
    if (!automacoes || typeof automacoes !== "object" || Array.isArray(automacoes)) return AI_DECIDE_PADRAO;
    const bruto = (automacoes as Record<string, unknown>).ai_decide;
    // Ausente, `null` ou lixo vindo de SQL/import: LIGADO. O interruptor desliga
    // quando o operador DESLIGA — nunca por omissão nem por valor ilegível.
    return typeof bruto === "boolean" ? bruto : AI_DECIDE_PADRAO;
  } catch (erro) {
    logger.warn("ai_decide: não deu para ler o interruptor da empresa — o passo não decide agora", {
      organizationId,
      detalhe: erro instanceof Error ? erro.message : String(erro),
    });
    return undefined;
  }
}
