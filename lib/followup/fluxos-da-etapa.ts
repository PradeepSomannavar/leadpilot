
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


export interface FluxoDeEtapa {
  id: string;
  name: string;

  sem_agente: boolean;
}


export type FluxosPorEtapa = ReadonlyMap<string, readonly FluxoDeEtapa[]>;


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

  const armed: Array<FluxoDeEtapa & { etapaId: string; versaoId: string }> = [];
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const { id, name, active_version_id: versionId } = row;
    if (typeof id !== "string" || typeof name !== "string" || name.length === 0) continue;
    if (typeof versionId !== "string") continue;
    const stageId = etapaQueOPointerArma({
      active_version_id: versionId,
      trigger_config: row.trigger_config,
      surface: typeof row.surface === "string" ? row.surface : null,
    });
    if (stageId) armed.push({ id, name, sem_agente: false, etapaId: stageId, versaoId: versionId });
  }
  const byStage = new Map<string, FluxoDeEtapa[]>();
  if (armed.length === 0) return byStage;

  const { data: versions, error: errorOfGraph } = await supabase
    .from("followup_flow_versions")
    .select("id, graph")
    .eq("organization_id", organizationId)
    .in("id", [...new Set(armed.map((a) => a.versaoId))]);
  if (errorOfGraph) throw new Error(errorOfGraph.message);
  const inByVersion = new Map<string, NoDeGatilho | null>();
  for (const v of (versions ?? []) as Array<{ id: string; graph: unknown }>) {


    const graphLocal = flowGraphSchema.safeParse(v.graph);
    inByVersion.set(v.id, graphLocal.success ? noDeGatilhoDoGrafo(graphLocal.data) : null);
  }



  const gateReal = createSupabaseFollowupGateDb(supabase);
  let agents: Promise<EnabledFollowupAgent[]> | null = null;
  const gateDb: FollowupGateDb = {
    loadEnabledPublishedFollowupAgents: (orgId) => (agents ??= gateReal.loadEnabledPublishedFollowupAgents(orgId)),
  };

  for (const { etapaId: stageIdLocal, versaoId: versionIdLocal, ...flow } of armed) {
    const inValue = inByVersion.get(versionIdLocal);
    if (!inValue) continue;
    const { barrado: blocked } = await decidirAgenteDoEnrollmentAutomatico(gateDb, organizationId, flow.id, inValue.pedeAgente);
    const item = { ...flow, sem_agente: blocked };
    const list = byStage.get(stageIdLocal);
    if (list) list.push(item);
    else byStage.set(stageIdLocal, [item]);
  }
  return byStage;
}


export function anexaFluxos<T extends { id: string }>(
  stages: readonly T[],
  flows: FluxosPorEtapa | null,
): Array<T & { fluxos?: FluxoDeEtapa[] }> {
  if (!flows) return stages.map((e) => ({ ...e }));
  return stages.map((e) => ({ ...e, fluxos: [...(flows.get(e.id) ?? [])] }));
}
