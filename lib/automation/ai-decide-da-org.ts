
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";


export const CHAVE_DAS_AUTOMACOES = "automacoes";


export const DEFAULT_AI_DECIDE = true;

export async function isAiDecideEnabled(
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
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return DEFAULT_AI_DECIDE;
    const automations = (settings as Record<string, unknown>)[CHAVE_DAS_AUTOMACOES];
    if (!automations || typeof automations !== "object" || Array.isArray(automations)) return DEFAULT_AI_DECIDE;
    const raw = (automations as Record<string, unknown>).ai_decide;


    return typeof raw === "boolean" ? raw : DEFAULT_AI_DECIDE;
  } catch (errorLocal) {
    logger.warn("ai_decide: não deu para ler o interruptor da empresa — o passo não decide agora", {
      organizationId,
      detalhe: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return undefined;
  }
}
