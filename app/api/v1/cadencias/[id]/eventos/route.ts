/** Actual event history, by organization and cadence, with stable pagination. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";
import { codificarPagina, lerPagina, paginaSchema } from "@/lib/cadencias/paginacao";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
export const dynamic = "force-dynamic";
const querySchema = paginaSchema.extend({ enrollment_id: z.uuid().optional() });
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const parsedQuery = querySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsedQuery.success) return fail("validation_failed", "Invalid query.", 422, { requestId });
  const { limit, cursor, enrollment_id: enrollmentId } = parsedQuery.data;
  const afterCursor = cursor ? lerPagina(cursor) : null;
  if (cursor && !afterCursor) return fail("invalid_cursor", "Invalid cursor.", 400, { requestId });
  const { id } = await ctx.params;
  const supabase = await createClient();
  let query = supabase.from("email_cadence_events").select("id, enrollment_id, tipo, passo_id, created_at")
    .eq("organization_id", authz.org.orgId).eq("cadence_id", id)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
  if (enrollmentId) query = query.eq("enrollment_id", enrollmentId);
  if (afterCursor) query = query.or(`created_at.lt.${afterCursor.instante},and(created_at.eq.${afterCursor.instante},id.lt.${afterCursor.id})`);
  const { data, error } = await query;
  if (error) return fail("internal_error", "We couldn't load the events.", 500, { requestId });
  const rows = data ?? []; const hasMore = rows.length > limit; const result = rows.slice(0, limit);
  const lastRow = result.at(-1);
  return ok(result, { requestId, meta: { cursor: hasMore && lastRow ? codificarPagina(lastRow.created_at, lastRow.id) : null, has_more: hasMore } });
}
