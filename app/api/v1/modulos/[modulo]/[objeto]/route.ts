import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { tabelaDoObjeto } from "@/lib/modulos/dados/tabela";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  contato: z.string().uuid().optional(),
  limite: z.coerce.number().int().min(1).max(200).default(50),
});

/** GET /api/v1/modulos/{modulo}/{objeto} — records stored by a data module. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ modulo: string; objeto: string }> },
): Promise<Response> {
  const { modulo: moduleId, objeto: objectId } = await params;

  const authorization = await requireRole("viewer", { resource: `modulos:${moduleId}` });
  if (!authorization.ok) return authorization.response;

  const rawQuery = Object.fromEntries(new URL(request.url).searchParams);
  const query = querySchema.safeParse(rawQuery);
  if (!query.success) {
    return fail("invalid_request", "Invalid request.", 400);
  }

  const target = await tabelaDoObjeto(moduleId, objectId);
  const admin = createAdminClient();

  /**
   * BOTH DENIALS RETURN THE SAME 404: "this module is not installed" and "your company has no
   * records for this module".
   */
  const hasNoRecords = async (): Promise<boolean> => {
    const { count, error } = await admin
      .from(target!.tabela)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", authorization.org.orgId)
      .limit(1);
    // Fail closed on read errors: when in doubt, the module does not exist for this company.
    if (error) return true;
    return (count ?? 0) === 0;
  };

  if (!target || (await hasNoRecords())) {
    return fail("not_found", "This module doesn't store this information on this installation.", 404);
  }

  let recordsQuery = admin
    .from(target.tabela)
    .select("*")
    .eq("organization_id", authorization.org.orgId);

  // Filter by contact only if the object DECLARED that reference: requesting a contact on an object
  // without one would silently return the entire organization's list.
  if (query.data.contato) {
    if (!target.refDoContato) {
      return fail("invalid_request", "This information isn't linked to a contact.", 400);
    }
    recordsQuery = recordsQuery.eq(target.refDoContato, query.data.contato);
  }

  const { data, error } = await recordsQuery.order("created_at", { ascending: false }).limit(query.data.limite);
  if (error) {
    return fail("upstream_unavailable", "Couldn't read it right now.", 503);
  }

  return ok({
    rotulo: target.rotulo,
    campos: target.campos,
    fichas: data ?? [],
  });
}
