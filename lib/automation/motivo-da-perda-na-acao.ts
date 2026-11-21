/** A AÇÃO `create_or_move_lead` QUE APONTA PARA UMA ETAPA DE PERDA PRECISA DO MOTIVO — NA PORTA. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/** O nome do campo na config — é ele que a recusa cita. */
export const CAMPO_DO_MOTIVO_DA_PERDA = "Loss reason";

/** O texto base da recusa (o `traduzir` a leva para o espanhol). */
export const MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO =
  "Choose the “Loss reason” in this action: the destination stage closes the deal as lost, and a deal can't be lost without a reason.";

/** A ação como o jsonb a guarda — só o que esta régua lê. */
interface AcaoDaRegra {
  type?: unknown;
  config?: unknown;
}

/** A etapa como `crm_stages` a devolve — só o que esta régua lê. */
export interface EtapaParaOMotivo {
  id: string;
  name?: string | null;
  is_lost?: boolean | null;
}

/** O motivo informado na config, aparado — `""` quando não há (regra antiga). */
export function motivoDaPerdaDaAcao(config: unknown): string {
  const valor = (config as { lost_reason?: unknown } | null | undefined)?.lost_reason;
  return typeof valor === "string" ? valor.trim() : "";
}

/** As ações `create_or_move_lead` que apontam para etapa de perda SEM motivo. */
export function acoesDePerdaSemMotivo(
  acoes: readonly AcaoDaRegra[] | undefined,
  etapas: readonly EtapaParaOMotivo[],
): Array<{ indice: number; etapa: EtapaParaOMotivo }> {
  const porId = new Map(etapas.map((etapa) => [etapa.id, etapa]));
  const faltando: Array<{ indice: number; etapa: EtapaParaOMotivo }> = [];
  (acoes ?? []).forEach((acao, indice) => {
    if (acao?.type !== "create_or_move_lead") return;
    const config = (acao.config ?? {}) as { stage_id?: unknown };
    const etapa = typeof config.stage_id === "string" ? porId.get(config.stage_id) : undefined;
    if (!etapa || etapa.is_lost !== true) return;
    if (motivoDaPerdaDaAcao(config).length > 0) return;
    faltando.push({ indice, etapa });
  });
  return faltando;
}

/** Os `stage_id` que alguma ação `create_or_move_lead` cita — o recorte da leitura. */
export function etapasCitadasPelasAcoes(
  acoes: readonly AcaoDaRegra[] | undefined,
): string[] {
  const ids = new Set<string>();
  for (const acao of acoes ?? []) {
    if (acao?.type !== "create_or_move_lead") continue;
    const stageId = (acao.config as { stage_id?: unknown } | null | undefined)?.stage_id;
    if (typeof stageId === "string" && stageId.length > 0) ids.add(stageId);
  }
  return [...ids];
}

/** As etapas citadas pelas ações, lidas na organização da regra. */
export async function lerEtapasDasAcoes(
  supabase: SupabaseClient,
  orgId: string,
  acoes: readonly AcaoDaRegra[] | undefined,
): Promise<{ erro: string } | { etapas: EtapaParaOMotivo[] }> {
  const ids = etapasCitadasPelasAcoes(acoes);
  if (ids.length === 0) return { etapas: [] };

  const { data, error } = await supabase
    .from("crm_stages")
    .select("id, name, is_lost")
    .eq("organization_id", orgId)
    .in("id", ids);
  if (error) return { erro: error.message };
  return { etapas: (data ?? []) as EtapaParaOMotivo[] };
}

/** A frase da recusa, com o nome da etapa: é o que a tela mostra ao salvar. */
export function mensagemDaEtapaDePerdaSemMotivo(
  etapas: readonly EtapaParaOMotivo[],
  idioma: Idioma,
): string {
  const nomes = etapas
    .map((etapa) => (etapa.name ?? "").trim())
    .filter((nome) => nome.length > 0)
    .map((nome) => `“${nome}”`);
  if (nomes.length === 0) return traduzir(MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO, idioma);
  return `${traduzir(MENSAGEM_ETAPA_DE_PERDA_SEM_MOTIVO, idioma)} ${traduzir(
    "Loss stage: {etapas}.",
    idioma,
  ).replace("{etapas}", nomes.join(", "))}`;
}
