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

/** O tamanho de página que a tela pede por padrão (issue #3172: 50/100/200). */
export const LEADS_POR_PAGINA = 50;

/** O teto do que a URL pode pedir. Acima disso a página é honesta, não gigante. */
export const LEADS_POR_PAGINA_MAX = 200;

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * A página pedida, inteiro ≥ 1 escrito só com dígitos. Ausente ou inválida
 * (`0`, `-3`, `abc`, `2x`) vale 1: responder `meta.page:
 */
function paginaPedida(bruto: string | null): number {
  if (bruto === null || !/^\d+$/.test(bruto.trim())) return 1;
  const n = Number(bruto.trim());
  return Number.isSafeInteger(n) && n >= 1 ? n : 1;
}

/**
 * O tamanho da página, entre 1 e `LEADS_POR_PAGINA_MAX`. Inválido ou ausente cai
 * no padrão;
 */
function porPaginaPedido(bruto: string | null): number {
  if (bruto === null || !/^\d+$/.test(bruto.trim())) return LEADS_POR_PAGINA;
  const n = Number(bruto.trim());
  if (!Number.isSafeInteger(n) || n < 1) return LEADS_POR_PAGINA;
  return Math.min(n, LEADS_POR_PAGINA_MAX);
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: pipelineId } = await ctx.params;

  // `viewer` é o piso: ler a lista do funil é a mesma permissão de abrir o
  // quadro. A ESCRITA continua onde sempre esteve, nas rotas de lead.
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const params = req.nextUrl.searchParams;
  const pagina = paginaPedida(params.get("page"));
  const porPagina = porPaginaPedido(params.get("per_page"));
  const de = (pagina - 1) * porPagina;

  const lidos = lerFiltrosDaLista(params);
  if (!lidos.ok) {
    return fail("validation_failed", t("Invalid parameters."), 422, {
      requestId,
      details: { [lidos.campo]: ["valor desconhecido"] },
    });
  }
  const filtros = lidos.filtros;

  const supabase = await createClient();

  const { data: funil, error: funilErr } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("id", pipelineId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (funilErr) {
    return fail("internal_error", funilErr.message, 500, { requestId });
  }
  if (!funil) {
    return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });
  }

  // O `count: "exact"` custava uma SEGUNDA consulta que avaliava o funil
  // inteiro (as mesmas 3.901 chamadas de `fn_can_view_lead` da página — medido …
  let consulta = supabase
    .from("crm_leads")
    .select("*")
    .eq("pipeline_id", pipelineId)
    .eq("organization_id", orgId)
    .neq("status", "archived");
  // Os filtros da barra (fatia 2): na consulta, para o `range` cortar o que JÁ
  // passou no filtro.
  if (filtros.status) consulta = consulta.eq("status", filtros.status);
  if (filtros.owner) {
    const dono = donoDoFiltro(filtros.owner);
    consulta =
      dono === "ninguem"
        ? consulta.is("owner_user_id", null).is("owner_agent_id", null)
        : consulta.eq(dono.coluna, dono.id);
  }
  const { data, error } = await consulta
    .order("position_in_stage")
    // O DESEMPATE (`.order("id")`). Sem ele, dois negócios com a MESMA
    // `position_in_stage` — o lote que gravou a mesma posição em N linhas, ou
    // duas etapas que compartilham a posição — saem na ordem que o plano
    // escolher: a página 2 pode repetir um item que já veio na 1 e pular outro.
    // Com o desempate, a mesma URL devolve sempre as mesmas linhas.
    .order("id")
    .range(de, de + porPagina);
  if (error) {
    return fail("internal_error", error.message, 500, { requestId });
  }

  const linhas = (data ?? []) as Lead[];
  // A linha extra não vai para a tela: ela existe só para dizer se há próxima.
  const hasMore = linhas.length > porPagina;

  return ok(hasMore ? linhas.slice(0, porPagina) : linhas, {
    requestId,
    meta: {
      page: pagina,
      per_page: porPagina,
      // Pelo que VOLTOU, não por uma contagem: `per_page + 1` linhas provam que
      // existe pelo menos mais uma.
      has_more: hasMore,
    },
  });
}
