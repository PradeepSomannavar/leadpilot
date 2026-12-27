/** GET /api/v1/ai/knowledge/sources/[id]/trechos */

import { randomUUID } from "node:crypto";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Read cap: a screen doesn't page through a thousand chunks, and the body doesn't need to carry them. */
const CAP = 200;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: sourceId } = await params;

  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const supabase = await createClient();

  const { data: source, error: sourceError } = await supabase
    .from("ai_knowledge_sources")
    .select("id, name, active_kb_version_id, chunks_count")
    .eq("id", sourceId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();

  if (sourceError) {
    console.error("[conhecimento-trechos] leitura da fonte falhou:", sourceError.message);
    return fail("internal_error", "Error reading the material.", 500, { requestId });
  }
  if (!source) {
    return fail("not_found", t("Material not found."), 404, { requestId });
  }

  const activeVersion = (source as { active_kb_version_id: string | null }).active_kb_version_id;
  if (!activeVersion) {
    // It's not an error: it's the state of one that hasn't been prepared yet. Returning 404 here
    // would make the screen say "not found" for a material that exists.
    return ok({ nome: (source as { name: string }).name, trechos: [], total: 0 }, { requestId });
  }

  const { data: chunks, error: chunksError } = await supabase
    .from("ai_chunks")
    .select("id, position, content, token_count, metadata")
    .eq("organization_id", activeOrg.orgId)
    .eq("knowledge_source_id", sourceId)
    .eq("kb_version_id", activeVersion)
    .order("position", { ascending: true })
    .limit(CAP);

  if (chunksError) {
    console.error("[conhecimento-trechos] leitura dos trechos falhou:", chunksError.message);
    return fail("internal_error", "Error reading the excerpts.", 500, { requestId });
  }

  return ok(
    {
      nome: (source as { name: string }).name,
      trechos: chunks ?? [],
      total: (source as { chunks_count: number }).chunks_count ?? (chunks ?? []).length,
      truncado: (chunks ?? []).length >= CAP,
    },
    { requestId },
  );
}
