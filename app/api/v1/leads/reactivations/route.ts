/** GET /api/v1/leads/reactivations — as propostas de retomada VIVAS da org. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export interface ReactivationLive {
  lead_id: string;
  proposal_id: string;
  expires_at: string;
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const guard = await requireRole("viewer", { requestId });
  if (!guard.ok) return guard.response;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_lead_reactivations")
    .select("id, lead_id, expires_at")
    .eq("organization_id", guard.org.orgId)
    .eq("status", "pending")
    .order("expires_at", { ascending: true });
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const items: ReactivationLive[] = (
    (data ?? []) as Array<{ id: string; lead_id: string; expires_at: string }>
  ).map((r) => ({ lead_id: r.lead_id, proposal_id: r.id, expires_at: r.expires_at }));

  return ok({ items }, { requestId });
}
