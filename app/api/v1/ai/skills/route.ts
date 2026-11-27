/** GET /api/v1/ai/skills */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { compararSkill, type ComparativoEntrada } from "@/lib/ai/skills/comparativo";
import { temPonteiroCanonico } from "@/lib/ai/skills/ponteiro-canonico";
import { temVersaoNovaNoCatalogo } from "@/lib/ai/skills/versao-nova-catalogo";
import { agentesComListaPropria } from "@/lib/ai/skills/skills-do-agente";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface PointerRow {
  name: string;
  version_id: string;
}
interface OrgPointerRow extends PointerRow {
  updated_at: string;
}
interface VersionRow {
  id: string;
  description: string;
  body: string;
  matcher: { any_keywords?: string[]; probe_keywords?: string[]; any_tags?: string[] };
  forked_from_version_id: string | null;
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "ai_skills" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const admin = createAdminClient();

  const { data: orgPointers, error: orgErr } = await admin
    .from("skill_pointers")
    .select("name, version_id, updated_at")
    .eq("organization_id", org.orgId);
  if (orgErr) {
    return fail("internal_error", "Error loading installed skills.", 500, { requestId });
  }

  const { data: platformPointers, error: platErr } = await admin
    .from("skill_pointers")
    .select("name, version_id")
    .is("organization_id", null);
  if (platErr) {
    return fail("internal_error", t("Error loading skills catalog."), 500, { requestId });
  }

  const orgRows = (
    (orgPointers ?? []) as Array<
      Omit<OrgPointerRow, "name" | "version_id"> & {
        name: string | null;
        version_id: string | null;
      }
    >
  ).filter(temPonteiroCanonico);
  const platformRows = (
    (platformPointers ?? []) as Array<{ name: string | null; version_id: string | null }>
  ).filter(temPonteiroCanonico) as PointerRow[];

  const versionIds = [...new Set([...orgRows, ...platformRows].map((p) => p.version_id))];
  let versions: VersionRow[] = [];
  if (versionIds.length > 0) {
    const { data: versionRows, error: versionError } = await admin
      .from("skill_versions")
      .select("id, description, body, matcher, forked_from_version_id")
      .in("id", versionIds);
    if (versionError) {
      return fail("internal_error", t("Error loading skills description."), 500, {
        requestId,
      });
    }
    versions = (versionRows ?? []) as VersionRow[];
  }
  const versionById = new Map(versions.map((v) => [v.id, v]));

  // CURRENT version of each skill in the platform catalog, by name. It's the target of the
  // new-version notice:
  const platformVersionByName = new Map(platformRows.map((p) => [p.name, p.version_id]));

  const installed = orgRows.map((p) => {
    const v = versionById.get(p.version_id);
    const forked = v?.forked_from_version_id;
    const platformVersion = platformVersionByName.get(p.name);
    const newVersion = temVersaoNovaNoCatalogo(forked, platformVersion);
    // Comparison (what changed) between the org's copy and the catalog's current version,
    // so the operator can decide to adopt (issue #1962).
    const catalogVersion = platformVersion ? versionById.get(platformVersion) : undefined;
    let comparison: ReturnType<typeof compararSkill> | null = null;
    if (newVersion && v && catalogVersion && v.matcher && catalogVersion.matcher) {
      const orgEntry: ComparativoEntrada = {
        description: v.description,
        body: v.body ?? "",
        matcher: v.matcher,
      };
      const catalogEntry: ComparativoEntrada = {
        description: catalogVersion.description,
        body: catalogVersion.body ?? "",
        matcher: catalogVersion.matcher,
      };
      comparison = compararSkill(orgEntry, catalogEntry);
    }
    return {
      name: p.name,
      description: v?.description ?? "",
      version_id: p.version_id,
      source: (forked ? "catalog" : "manual") as "catalog" | "manual",
      // It only makes sense for a catalog skill: the org's copy came from a fork of a
      // platform version;
      versao_nova_catalogo: newVersion,
      comparativo: comparison,
      updated_at: p.updated_at,
    };
  });

  const installedNames = new Set(installed.map((i) => i.name));
  const catalog = platformRows
    .filter((p) => !installedNames.has(p.name))
    .map((p) => ({ name: p.name, description: versionById.get(p.version_id)?.description ?? "" }));

  // Who does NOT receive an installed skill now (skills per agent, 9107): the screen
  // names those agents in the installation notice instead of saying it applies to all.
  let agentsWithOwnList: Awaited<ReturnType<typeof agentesComListaPropria>>;
  try {
    agentsWithOwnList = await agentesComListaPropria(admin, org.orgId);
  } catch {
    return fail("internal_error", t("Error loading the agents with their own skill list."), 500, {
      requestId,
    });
  }

  return ok({ installed, catalog, agentes_com_lista_propria: agentsWithOwnList }, { requestId });
}
