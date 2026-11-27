/**
 * GET /api/v1/cadencias — lists sequences to display and to choose where to enroll
 * a lead. The minimum role is therefore `agent`, not `manager`:
 */
import { randomUUID } from "node:crypto";
import { codificarPagina, lerPagina } from "@/lib/cadencias/paginacao";
import { cadenciasLigadas } from "@/lib/cadencias/modulo";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { configuracaoPadrao } from "@/lib/cadencias/exemplos";
import { criarCadenciaSchema, listarCadenciasSchema } from "@/lib/cadencias/schemas";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const LIST_COLUMNS =
  "id, name, status, configuracao, versao, created_at, updated_at, created_by, updated_by";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = listarCadenciasSchema.safeParse(params);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, { requestId, details: parsed.error.flatten() });
  }
  const q = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("email_cadences")
    .select(LIST_COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.status) query = query.eq("status", q.status);
  if (q.cursor) {
    const c = lerPagina(q.cursor);
    if (!c) return fail("invalid_cursor", t("Invalid cursor."), 400, { requestId });
    query = query.or(`updated_at.lt.${c.instante},and(updated_at.eq.${c.instante},id.lt.${c.id})`);
  }

  const { data, error } = await query;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const rows = data ?? [];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const lastRow = page[page.length - 1] as { updated_at: string; id: string } | undefined;

  return ok(page, {
    requestId,
    meta: { cursor: hasMore && lastRow ? codificarPagina(lastRow.updated_at, lastRow.id) : null, has_more: hasMore },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "cadencias" });
  if (!authz.ok) return authz.response;
  if (!(await cadenciasLigadas(createAdminClient(), authz.org.orgId))) return fail("not_found", "Module unavailable.", 404, { requestId });
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = criarCadenciaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const input = parsed.data;

  // ADMIN client for writes: `authenticated` only has SELECT in 0428 (same
  // split as `campaigns`, 0375) — the server writes using `org.orgId` from …
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("email_cadences")
    .insert({
      organization_id: org.orgId,
      name: input.name,
      status: "rascunho",
      configuracao: { ...configuracaoPadrao(), tagDoSegmento: input.tagDoSegmento ?? "" },
      passos: [],
      created_by: user.id,
      updated_by: user.id,
    })
    .select(LIST_COLUMNS)
    .single();
  if (error || !data) {
    return fail("internal_error", error?.message ?? t("We couldn't create the sequence."), 500, { requestId });
  }

  const created = data as unknown as { id: string };
  void audit({
    action: "cadencia.created",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "email_cadence",
    resourceId: created.id,
    requestId,
  });

  return ok(data, { requestId, status: 201 });
}
