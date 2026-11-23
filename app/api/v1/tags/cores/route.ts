/**
 * GET /api/v1/tags/cores — as cores das etiquetas da organização ativa
 * (issue #1271, fatia S6 da #852).
 */
import { randomUUID } from "node:crypto";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { etiquetasComCor } from "@/lib/tags/cor-da-etiqueta";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("viewer", { requestId, resource: "settings_tags" });
  if (!auth.ok) return auth.response;

  const db = await createClient();
  const { data, error } = await db
    .from("organizations")
    .select("settings")
    .eq("id", auth.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't load the colors.", 500, { requestId });

  // The SAME function used by the chip map (`etiquetasComCor`): one
  // interpretation of "tag with a color", testable without a server.
  const tags = etiquetasComCor(data?.settings ?? null);
  return ok(tags, { requestId, meta: { total: tags.length } });
}
