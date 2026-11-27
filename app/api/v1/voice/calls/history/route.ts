/** GET /api/v1/voice/calls/history — the organization's call history. */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { idsDeContatosPessoais } from "@/app/api/v1/conversations/_handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "voice_calls" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const { searchParams } = new URL(req.url);
  const limit = Math.min(Number(searchParams.get("limit") ?? "50") || 50, 200);
  // `id`: the call panel checks ONE call with the server. Looking for it
  // among the organization's N most recent failed in a busy office.
  const id = searchParams.get("id");
  if (id !== null && !z.string().uuid().safeParse(id).success) {
    return fail("invalid_request", "id must be a uuid.", 400, { requestId });
  }

  const supabase = await createClient();
  let query = supabase
    .from("voice_calls")
    .select(
      "id, contact_id, direction, peer_phone, status, end_reason, started_at, answered_at, ended_at, duration_ms, owner_user_id, created_by",
    )
    .eq("organization_id", activeOrg.orgId);
  // A personal call disappears from the history and only comes back when unmarked (spec 21,
  // step 14) — the same id primitive as the inbox list.
  const pessoais = await idsDeContatosPessoais(supabase, activeOrg.orgId);
  if (pessoais.length > 0) {
    query = query.not("contact_id", "in", `(${pessoais.join(",")})`);
  }
  if (id) query = query.eq("id", id);
  const { data, error } = await query.order("started_at", { ascending: false }).limit(limit);

  // AN ERROR IS NOT AN EMPTY LIST.
  if (error) {
    logger.error("voice: histórico de chamadas falhou", {
      request_id: requestId,
      organization_id: activeOrg.orgId,
      error: error.message,
    });
    return fail("internal_error", error.message, 500, { requestId });
  }
  return ok(data ?? [], { requestId, meta: { has_more: (data?.length ?? 0) === limit } });
}
