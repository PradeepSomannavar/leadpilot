import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { temPonteiroCanonico } from "@/lib/ai/skills/ponteiro-canonico";
import { temVersaoNovaNoCatalogo } from "@/lib/ai/skills/versao-nova-catalogo";
import { compararSkill, type ComparativoEntrada } from "@/lib/ai/skills/comparativo";
import type { SkillsState } from "@/hooks/ai/useSkills";
import { traduzir } from "@/lib/i18n/dicionario";
import { agentesComListaPropria } from "@/lib/ai/skills/skills-do-agente";
import { SkillsClient } from "./_client";

export const dynamic = "force-dynamic";

export default async function SkillsPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const admin = createAdminClient();

  const [{ data: orgPointers }, { data: platformPointers }] = await Promise.all([
    admin.from("skill_pointers").select("name, version_id, updated_at").eq("organization_id", activeOrg.orgId),
    admin.from("skill_pointers").select("name, version_id").is("organization_id", null),
  ]);

  const orgRows = (orgPointers ?? []).filter(temPonteiroCanonico);
  const platformRows = (platformPointers ?? []).filter(temPonteiroCanonico);
  const versionIds = [...new Set([...orgRows, ...platformRows].map((p) => p.version_id))];

  const { data: versionsRaw } =
    versionIds.length > 0
      ? await admin
          .from("skill_versions")
          .select("id, description, body, matcher, forked_from_version_id")
          .in("id", versionIds)
      : { data: [] };
  const versionById = new Map((versionsRaw ?? []).map((v) => [v.id, v]));

  // Same rule as GET /api/v1/ai/skills (temVersaoNovaNoCatalogo), by name,
  // so the new-version notice is ready at first paint (SSR), not just …
  const platformVersionByName = new Map(platformRows.map((p) => [p.name, p.version_id]));

  const installed: SkillsState["installed"] = orgRows.map((p) => {
    const v = versionById.get(p.version_id);
    const forked = v?.forked_from_version_id;
    const platform = platformVersionByName.get(p.name);
    const newVersion = temVersaoNovaNoCatalogo(forked, platform);
    // Comparison (what changed) between the organization's copy and the current catalog version:
    // same rule as GET /api/v1/ai/skills, ready at first paint (SSR).
    const catalogVersion = platform ? versionById.get(platform) : undefined;
    let comparison: ReturnType<typeof compararSkill> | null = null;
    if (newVersion && v && catalogVersion && v.matcher && catalogVersion.matcher) {
      const inputOrg: ComparativoEntrada = {
        description: v.description,
        body: v.body ?? "",
        matcher: v.matcher,
      };
      const catalogInput: ComparativoEntrada = {
        description: catalogVersion.description,
        body: catalogVersion.body ?? "",
        matcher: catalogVersion.matcher,
      };
      comparison = compararSkill(inputOrg, catalogInput);
    }
    return {
      name: p.name,
      description: v?.description ?? "",
      version_id: p.version_id,
      source: (forked ? "catalog" : "manual") as "catalog" | "manual",
      versao_nova_catalogo: newVersion,
      comparativo: comparison,
      updated_at: p.updated_at,
    };
  });

  const installedNames = new Set(installed.map((i) => i.name));
  const catalog: SkillsState["catalog"] = platformRows
    .filter((p) => !installedNames.has(p.name))
    .map((p) => ({ name: p.name, description: versionById.get(p.version_id)?.description ?? "" }));

  const initialState: SkillsState = {
    installed,
    catalog,
    agentes_com_lista_propria: await agentesComListaPropria(admin, activeOrg.orgId),
  };
  const language = user.idioma;

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{traduzir("AI Skills", language)}</h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Specialized skills your agents load only when the conversation calls for them — install ready-made ones from the catalog or upload your own.",
            language,
          )}
        </p>
      </header>
      <SkillsClient initialState={initialState} />
    </div>
  );
}
