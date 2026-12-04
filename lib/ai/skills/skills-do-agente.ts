
import type { SupabaseClient } from "@supabase/supabase-js";

import { temPonteiroCanonico } from "./ponteiro-canonico";

export interface SkillDisponivel {
  name: string;
  description: string;
}

export interface AgenteComListaPropria {
  id: string;
  name: string;
  skill_names: string[];
}

export async function skillsDisponiveis(
  db: SupabaseClient,
  organizationId: string,
): Promise<SkillDisponivel[]> {
  const { data: pointers, error: pointersError } = await db
    .from("skill_pointers")
    .select("organization_id, name, version_id")
    .or(`organization_id.eq.${organizationId},organization_id.is.null`);
  if (pointersError) throw new Error(`skills_disponiveis: ${pointersError.message}`);
  const canonicalItems = (
    (pointers ?? []) as Array<{
      organization_id: string | null;
      name: string | null;
      version_id: string | null;
    }>
  ).filter(temPonteiroCanonico);
  if (canonicalItems.length === 0) return [];

  const { data: versions, error: versionsError } = await db
    .from("skill_versions")
    .select("id, description")
    .in("id", [...new Set(canonicalItems.map((p) => p.version_id))]);
  if (versionsError) throw new Error(`skills_disponiveis: ${versionsError.message}`);
  const description = new Map(
    ((versions ?? []) as Array<{ id: string; description: string }>).map((v) => [v.id, v.description]),
  );


  const byName = new Map<string, { daOrg: boolean; skill: SkillDisponivel }>();
  for (const p of canonicalItems) {
    const fromOrg = p.organization_id !== null;
    if (byName.get(p.name)?.daOrg === true && !fromOrg) continue;
    byName.set(p.name, {
      daOrg: fromOrg,
      skill: { name: p.name, description: description.get(p.version_id) ?? "" },
    });
  }
  return [...byName.values()]
    .map((x) => x.skill)
    .sort((a, b) => a.name.localeCompare(b.name));
}


export async function agentesComListaPropria(
  db: SupabaseClient,
  organizationId: string,
): Promise<AgenteComListaPropria[]> {
  const { data: agents, error: agentsError } = await db
    .from("ai_agents")
    .select("id, name, published_version_id")
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .not("published_version_id", "is", null);
  if (agentsError) throw new Error(`agentes_com_lista_propria: ${agentsError.message}`);
  const liveItems = (agents ?? []) as Array<{
    id: string;
    name: string;
    published_version_id: string;
  }>;
  if (liveItems.length === 0) return [];

  const { data: versions, error: versionsError } = await db
    .from("ai_agent_versions")
    .select("id, skill_names")
    .eq("organization_id", organizationId)
    .in(
      "id",
      liveItems.map((a) => a.published_version_id),
    )
    .not("skill_names", "is", null);
  if (versionsError) throw new Error(`agentes_com_lista_propria: ${versionsError.message}`);
  const versionList = new Map(
    ((versions ?? []) as Array<{ id: string; skill_names: string[] }>).map((v) => [v.id, v.skill_names]),
  );
  return liveItems.flatMap((a) => {
    const list = versionList.get(a.published_version_id);
    return list === undefined ? [] : [{ id: a.id, name: a.name, skill_names: list }];
  });
}
