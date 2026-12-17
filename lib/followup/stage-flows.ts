
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createSupabaseFollowupGateDb,
  decideAutomaticEnrollmentAgent,
  graphTriggerNode,
  type EnabledFollowupAgent,
  type FollowupGateDb,
  type TriggerNode,
} from "./agent-followup-gate";
import { stageArmedByPointer } from "./stage-trigger";
import { flowGraphSchema } from "./graph-schema";


export interface StageFlow {
  id: string;
  name: string;

  sem_agente: boolean;
}


export type FlowsByStage = ReadonlyMap<string, readonly StageFlow[]>;


export async function loadFlowsByStage(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<Map<string, StageFlow[]>> {
  const { data, error } = await supabase
    .from("followup_flow_pointers")
    // `organization_id` explícito mesmo com RLS: é a convenção do repo para toda
    // leitura de tenant, e é a rede que sobra se a policy mudar.
    .select("id, name, active_version_id, trigger_config, surface")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .order("name", { ascending: true });
  if (error) throw new Error(error.message);

  const armed: Array<StageFlow & { etapaId: string; versaoId: string }> = [];
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const { id, name, active_version_id: versionId } = row;
    if (typeof id !== "string" || typeof name !== "string" || name.length === 0) continue;
    if (typeof versionId !== "string") continue;
    const stageId = stageArmedByPointer({
      active_version_id: versionId,
      trigger_config: row.trigger_config,
      surface: typeof row.surface === "string" ? row.surface : null,
    });
    if (stageId) armed.push({ id, name, sem_agente: false, etapaId: stageId, versaoId: versionId });
  }
  const byStage = new Map<string, StageFlow[]>();
  if (armed.length === 0) return byStage;

  const { data: versions, error: errorOfGraph } = await supabase
    .from("followup_flow_versions")
    .select("id, graph")
    .eq("organization_id", organizationId)
    .in("id", [...new Set(armed.map((a) => a.versaoId))]);
  if (errorOfGraph) throw new Error(errorOfGraph.message);
  const inByVersion = new Map<string, TriggerNode | null>();
  for (const v of (versions ?? []) as Array<{ id: string; graph: unknown }>) {


    const graphLocal = flowGraphSchema.safeParse(v.graph);
    inByVersion.set(v.id, graphLocal.success ? graphTriggerNode(graphLocal.data) : null);
  }



  const gateReal = createSupabaseFollowupGateDb(supabase);
  let agents: Promise<EnabledFollowupAgent[]> | null = null;
  const gateDb: FollowupGateDb = {
    loadEnabledPublishedFollowupAgents: (orgId) => (agents ??= gateReal.loadEnabledPublishedFollowupAgents(orgId)),
  };

  for (const { etapaId: stageIdLocal, versaoId: versionIdLocal, ...flow } of armed) {
    const inValue = inByVersion.get(versionIdLocal);
    if (!inValue) continue;
    const { barrado: blocked } = await decideAutomaticEnrollmentAgent(gateDb, organizationId, flow.id, inValue.pedeAgente);
    const item = { ...flow, sem_agente: blocked };
    const list = byStage.get(stageIdLocal);
    if (list) list.push(item);
    else byStage.set(stageIdLocal, [item]);
  }
  return byStage;
}


export function anexaFluxos<T extends { id: string }>(
  stages: readonly T[],
  flows: FlowsByStage | null,
): Array<T & { fluxos?: StageFlow[] }> {
  if (!flows) return stages.map((e) => ({ ...e }));
  return stages.map((e) => ({ ...e, fluxos: [...(flows.get(e.id) ?? [])] }));
}
