/** GET /api/v1/ai/automation-active — is automated customer service available for this organization? */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isAgentServing } from "@/lib/ai/agents/in-air";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "ai_agents" });
  if (!authz.ok) return authz.response;

  const supabase = await createClient();
  // `head: true` + `count` no longer works: the rule checks four columns per
  // row, and a database count cannot answer it without duplicating the rule in …
  const { data, error } = await supabase
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", authz.org.orgId)
    .is("archived_at", null);

  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ ativo: (data ?? []).some(isAgentServing) }, { requestId });
}
