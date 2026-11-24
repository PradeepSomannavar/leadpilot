/** GET /api/v1/ai/knowledge/sources/[id]/conteudo */

import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { lerConteudoDoMaterial } from "@/lib/ai/knowledge/conteudo-do-material";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const { id: sourceId } = await params;

  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const supabase = await createClient();
  const leitura = await lerConteudoDoMaterial(supabase, {
    orgId: authz.org.orgId,
    sourceId,
  });

  if (!leitura.ok) {
    // "doesn't exist in this organization" and "the database failed" are opposite
    // diagnoses:
    if (leitura.falha === "nao_encontrado") {
      return fail("not_found", t("Material not found."), 404, { requestId });
    }
    return fail("internal_error", "Error reading the material.", 500, { requestId });
  }

  return ok(leitura.material, { requestId });
}
