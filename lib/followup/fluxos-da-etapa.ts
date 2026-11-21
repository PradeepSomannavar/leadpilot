/**
 * «Quais fluxos de follow-up disparam quando o negócio ENTRA nesta etapa?» —
 * a leitura que faltava (issue #3603).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createSupabaseFollowupGateDb,
  decidirAgenteDoEnrollmentAutomatico,
  noDeGatilhoDoGrafo,
  type EnabledFollowupAgent,
  type FollowupGateDb,
  type NoDeGatilho,
} from "./agent-followup-gate";
import { etapaQueOPointerArma } from "./gatilho-etapa";
import { flowGraphSchema } from "./graph-schema";

/** O mínimo que a tela precisa para citar o fluxo — id para link futuro, nome para ler. */
export interface FluxoDeEtapa {
  id: string;
  name: string;
  /** Pede IA e nenhum agente publicado com follow-up ligado o arma: o motor o barra. */
  sem_agente: boolean;
}

/** `stage_id` → fluxos armados nele, na ordem de nome. */
export type FluxosPorEtapa = ReadonlyMap<string, readonly FluxoDeEtapa[]>;

/**
 * Lê os fluxos armados por etapa da organização. Custa no máximo TRÊS leituras
 * por requisição, nenhuma por etapa:
 */
export async function carregaFluxosPorEtapa(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<Map<string, FluxoDeEtapa[]>> {
  const { data, error } = await supabase
    .from("followup_flow_pointers")
    // `organization_id` explícito mesmo com RLS: é a convenção do repo para toda
    // leitura de tenant, e é a rede que sobra se a policy mudar.
    .select("id, name, active_version_id, trigger_config, surface")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);

  const armados: Array<FluxoDeEtapa & { etapaId: string; versaoId: string }> = [];
  for (const linha of (data ?? []) as Array<Record<string, unknown>>) {
    const { id, name, active_version_id: versaoId } = linha;
    if (typeof id !== "string" || typeof name !== "string" || name.length === 0) continue;
    if (typeof versaoId !== "string") continue;
    const etapaId = etapaQueOPointerArma({
      active_version_id: versaoId,
      trigger_config: linha.trigger_config,
      surface: typeof linha.surface === "string" ? linha.surface : null,
    });
    if (etapaId) armados.push({ id, name, sem_agente: false, etapaId, versaoId });
  }
  const porEtapa = new Map<string, FluxoDeEtapa[]>();
  if (armados.length === 0) return porEtapa;

  const { data: versoes, error: erroDoGrafo } = await supabase
    .from("followup_flow_versions")
    .select("id, graph")
    .eq("organization_id", organizationId)
    .in("id", [...new Set(armados.map((a) => a.versaoId))]);
  if (erroDoGrafo) throw new Error(erroDoGrafo.message);
  const noPorVersao = new Map<string, NoDeGatilho | null>();
  for (const v of (versoes ?? []) as Array<{ id: string; graph: unknown }>) {
    // O motor faz `flowGraphSchema.parse` e falha o evento num grafo inválido:
    // nos dois casos nada dispara, então aqui ele vale como "sem gatilho".
    const grafo = flowGraphSchema.safeParse(v.graph);
    noPorVersao.set(v.id, grafo.success ? noDeGatilhoDoGrafo(grafo.data) : null);
  }

  // Os agentes da org são lidos UMA vez e servidos à função do motor para cada
  // fluxo — a decisão é a dele, a ida ao banco é uma só.
  const gateReal = createSupabaseFollowupGateDb(supabase);
  let agentes: Promise<EnabledFollowupAgent[]> | null = null;
  const gateDb: FollowupGateDb = {
    loadEnabledPublishedFollowupAgents: (orgId) => (agentes ??= gateReal.loadEnabledPublishedFollowupAgents(orgId)),
  };

  for (const { etapaId, versaoId, ...fluxo } of armados) {
    const no = noPorVersao.get(versaoId);
    if (!no) continue;
    const { barrado } = await decidirAgenteDoEnrollmentAutomatico(gateDb, organizationId, fluxo.id, no.pedeAgente);
    const item = { ...fluxo, sem_agente: barrado };
    const lista = porEtapa.get(etapaId);
    if (lista) lista.push(item);
    else porEtapa.set(etapaId, [item]);
  }
  return porEtapa;
}

/** Anexa `fluxos` a cada etapa que tem fluxo armado. */
export function anexaFluxos<T extends { id: string }>(
  etapas: readonly T[],
  fluxos: FluxosPorEtapa | null,
): Array<T & { fluxos?: FluxoDeEtapa[] }> {
  if (!fluxos) return etapas.map((e) => ({ ...e }));
  return etapas.map((e) => ({ ...e, fluxos: [...(fluxos.get(e.id) ?? [])] }));
}
