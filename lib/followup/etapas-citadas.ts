import type { SupabaseClient } from "@supabase/supabase-js";

import type { FlowNode } from "./graph-schema";
import type { ValueNames } from "./vocabulario";


export interface ReferencedStage {

  nome: string;
  arquivada: boolean;

  isPerda: boolean;

  settingsDoFunil: unknown;
}

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export function referencedStageIds(nodes: readonly FlowNode[]): string[] {
  const ids = new Set<string>();
  for (const node of nodes) {


    if (node.type === "move_lead") {
      if (UUID_RX.test(node.config.stage_id.trim())) ids.add(node.config.stage_id.trim());
      continue;
    }
    if (node.type !== "condition") continue;
    for (const check of node.config.checks) {
      const valueLocal = String(check.value).trim();
      if (check.field === "lead_stage" && UUID_RX.test(valueLocal)) ids.add(valueLocal);
    }
  }
  return [...ids];
}

type Row = { id: string; name: string; is_archived: boolean; is_lost: boolean | null; crm_pipelines: { name: string; settings: unknown } | { name: string; settings?: unknown }[] | null };

export async function loadReferencedStages(
  client: SupabaseClient,
  orgId: string,
  nodes: readonly FlowNode[],
): Promise<{ ok: true; etapas: Map<string, ReferencedStage> } | { ok: false; mensagem: string }> {
  const stages = new Map<string, ReferencedStage>();
  const ids = referencedStageIds(nodes);
  if (ids.length === 0) return { ok: true, etapas: stages };

  const { data, error } = await client
    .from("crm_stages")
    .select("id, name, is_archived, is_lost, crm_pipelines(name, settings)")
    .eq("organization_id", orgId)
    .in("id", ids);


  if (error) return { ok: false, mensagem: error.message };

  for (const row of (data ?? []) as Row[]) {
    const pipeline = Array.isArray(row.crm_pipelines) ? row.crm_pipelines[0] : row.crm_pipelines;
    stages.set(row.id, {
      nome: pipeline?.name ? `${row.name} · ${pipeline.name}` : row.name,
      arquivada: row.is_archived,
      isPerda: row.is_lost === true,
      settingsDoFunil: (pipeline as { settings?: unknown } | undefined)?.settings ?? null,
    });
  }
  return { ok: true, etapas: stages };
}


export function singlePipelineForStages(pipelines: unknown): string | null {
  if (!Array.isArray(pipelines)) return null;
  const distinct = new Set(pipelines.filter((f): f is string => typeof f === "string" && f !== ""));
  return distinct.size === 1 ? [...distinct][0]! : null;
}

export function stageNames(stagesLocal: ReadonlyMap<string, ReferencedStage>): ValueNames {
  return { etapa: (id) => stagesLocal.get(id)?.nome ?? null };
}
