/** GET /api/v1/pipelines/[id]/leads?page=&per_page=&owner=&status= */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { donoDoFiltro, lerFiltrosDaLista } from "@/lib/kanban/filtros-da-lista";
import { createClient } from "@/lib/supabase/server";
import type { Lead } from "@/lib/types/leads";

export const dynamic = "force-dynamic";

/** The default page size requested by the UI (issue #3172: 50/100/200). */
export const LEADS_POR_PAGINA = 50;

/** The maximum page size the URL can request. Above this, the page stays honest rather than huge. */
export const LEADS_POR_PAGINA_MAX = 200;

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * The requested page, an integer ≥ 1 written using digits only. Missing or invalid
 * (`0`, `-3`, `abc`, `2x`) defaults to 1: returning `meta.page:
 */
function requestedPage(bruto: string | null): number {
  if (bruto === null || !/^\d+$/.test(bruto.trim())) return 1;
  const n = Number(bruto.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : 1;
}

/**
 * The page size, between 1 and `LEADS_POR_PAGINA_MAX`. Missing or invalid values
 * use the default;
 */
function requestedPageSize(bruto: string | null): number {
  if (bruto === null || !/^\d+$/.test(bruto.trim())) return LEADS_POR_PAGINA;
  const n = Number(bruto.trim());
  if (!Number.isSafeInteger(n) || n < 1) return LEADS_POR_PAGINA;
  return Math.min(n, LEADS_POR_PAGINA_MAX);
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: pipelineId } = await ctx.params;

  // `viewer` is the minimum role: reading the pipeline list requires the same
  // permission as opening the board. WRITES remain where they have always been, in the lead routes.
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;

  const params = req.nextUrl.searchParams;
  const page = requestedPage(params.get("page"));
  const pageSize = requestedPageSize(params.get("per_page"));
  const de = (page - 1) * pageSize;

  const filterResult = lerFiltrosDaLista(params);
  if (!filterResult.ok) {
    return fail("validation_failed", t("Invalid parameters."), 422, {
      requestId,
      details: { [filterResult.campo]: ["valor desconhecido"] },
    });
  }
  const filters = filterResult.filtros;

  const supabase = await createClient();

  const { data: pipeline, error: pipelineError } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (pipelineError) {
    return fail("internal_error", pipelineError.message, 500, { requestId });
  }
  if (!pipeline) {
    return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });
  }

  // `count: "exact"` required a SECOND query that evaluated the entire pipeline
  // (the same 3,901 `fn_can_view_lead` calls as the page — measured …).
  let query = supabase
    .from("crm_leads")
    .select("*")
    .eq("pipeline_id", pipelineId)
    .eq("organization_id", orgId)
    .neq("status", "archived");
  // Toolbar filters (part 2): apply them in the query so `range` slices only rows
  // that have ALREADY passed the filters.
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.owner) {
    const owner = donoDoFiltro(filters.owner);
    query =
      owner === "ninguem"
        ? query.is("owner_user_id", null).is("owner_agent_id", null)
        : query.eq(owner.coluna, owner.id);
  }
  const { data, error } = await query
    .order("position_in_stage")
    // O DESEMPATE (`.order("id")`). Sem ele, dois negócios com a MESMA
    // `position_in_stage` — o lote que gravou a mesma posição em N linhas, ou
    // duas etapas que compartilham a posição — saem na ordem que o plano
    // escolher: a página 2 pode repetir um item que já veio na 1 e pular outro.
    // Com o desempate, a mesma URL devolve sempre as mesmas linhas.
    .order("id")
    .range(de, de + pageSize);
  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }

  const rows = (data ?? []) as Lead[];
  // The extra row is not returned to the UI; it only tells us whether there is another page.
  const hasMore = rows.length > pageSize;

  return ok(hasMore ? rows.slice(0, pageSize) : rows, {
    requestId,
    meta: {
      page: page,
      per_page: pageSize,
      // The returned rows prove this, not a count: `per_page + 1` rows mean
      // there is at least one more.
      has_more: hasMore,
    },
  });
}
