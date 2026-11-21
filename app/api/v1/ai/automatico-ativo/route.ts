/** GET /api/v1/ai/automatico-ativo — existe atendimento automático nesta org? */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { agenteAtende } from "@/lib/ai/agents/no-ar";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "ai_agents" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  // `head: true` + `count` não serve mais: a régua olha quatro colunas por
  // linha, e uma contagem no banco não sabe respondê-la sem duplicar a regra em …
  const { data, error } = await supabase
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", authz.org.orgId)
    .is("archived_at", null);

  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ ativo: (data ?? []).some(agenteAtende) }, { requestId });
}
