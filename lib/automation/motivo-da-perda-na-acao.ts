
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";


export const CAMPO_DO_MOTIVO_DA_PERDA = "Loss reason";


export const MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO =
  "Choose the “Loss reason” in this action: the destination stage closes the deal as lost, and a deal can't be lost without a reason.";


interface RuleAction {
  type?: unknown;
  config?: unknown;
}


export interface EtapaParaOMotivo {
  id: string;
  name?: string | null;
  is_lost?: boolean | null;
}


export function motivoDaPerdaDaAcao(config: unknown): string {
  const value = (config as { lost_reason?: unknown } | null | undefined)?.lost_reason;
  return typeof value === "string" ? value.trim() : "";
}


export function acoesDePerdaSemMotivo(
  actions: readonly RuleAction[] | undefined,
  stages: readonly EtapaParaOMotivo[],
): Array<{ indice: number; etapa: EtapaParaOMotivo }> {
  const byId = new Map(stages.map((stage) => [stage.id, stage]));
  const missing: Array<{ indice: number; etapa: EtapaParaOMotivo }> = [];
  (actions ?? []).forEach((action, index) => {
    if (action?.type !== "create_or_move_lead") return;
    const config = (action.config ?? {}) as { stage_id?: unknown };
    const stage = typeof config.stage_id === "string" ? byId.get(config.stage_id) : undefined;
    if (!stage || stage.is_lost !== true) return;
    if (motivoDaPerdaDaAcao(config).length > 0) return;
    missing.push({ indice: index, etapa: stage });
  });
  return missing;
}


export function etapasCitadasPelasAcoes(
  actions: readonly RuleAction[] | undefined,
): string[] {
  const ids = new Set<string>();
  for (const action of actions ?? []) {
    if (action?.type !== "create_or_move_lead") continue;
    const stageId = (action.config as { stage_id?: unknown } | null | undefined)?.stage_id;
    if (typeof stageId === "string" && stageId.length > 0) ids.add(stageId);
  }
  return [...ids];
}


export async function lerEtapasDasAcoes(
  supabase: SupabaseClient,
  orgId: string,
  actions: readonly RuleAction[] | undefined,
): Promise<{ erro: string } | { etapas: EtapaParaOMotivo[] }> {
  const ids = etapasCitadasPelasAcoes(actions);
  if (ids.length === 0) return { etapas: [] };

  const { data, error } = await supabase
    .from("crm_stages")
    .select("id, name, is_lost")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error) return { erro: error.message };
  return { etapas: (data ?? []) as EtapaParaOMotivo[] };
}


export function mensagemDaEtapaDePerdaSemMotivo(
  stages: readonly EtapaParaOMotivo[],
  language: Idioma,
): string {
  const names = stages
    .map((stage) => (stage.name ?? "").trim())
    .filter((name) => name.length > 0)
    .map((name) => `“${name}”`);
  if (names.length === 0) return traduzir(MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO, language);
  return `${traduzir(MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO, language)} ${traduzir(
    "Loss stage: {etapas}.",
    language,
  ).replace("{etapas}", names.join(", "))}`;
}
