import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET /api/v1/products — the active organization's catalog. `?busca=` filters
 * on the server.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  FAIXA_ALEM_DO_FIM,
  filtroDaBuscaDoCatalogo,
  intervaloDaPagina,
  paginaPedida,
  PRODUTOS_POR_PAGINA,
} from "@/lib/catalogo/busca-da-tela";
import { moedaDaOrganizacao } from "@/lib/catalogo/moeda-da-org";
import { guardarFotosPorUrl } from "@/lib/catalogo/fotos-por-url";
import { apagarDoBucket } from "@/lib/catalogo/fotos-no-bucket";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { COLUNAS_DO_PRODUTO, produtoCreateSchema } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;

  const params = req.nextUrl.searchParams;
  const filter = filtroDaBuscaDoCatalogo(params.get("busca"));
  // Pagination is OPTIONAL: without `pagina`, return the usual response (up to
  // 500 rows, without `meta`) because the proposal product picker uses this route.
  const requestedPage = paginaPedida(params.get("pagina"));
  const paginado = requestedPage !== null;
  const page = requestedPage ?? 1;

  // Search terms below the minimum (`"c"`, `", ,"`, `"()"`) are NOT sent to the
  // database and return an empty list, matching contact search behavior.
  if (filter === null && (params.get("busca")?.trim() ?? "") !== "") {
    if (!paginado) return ok([], { requestId });
    return ok([], { requestId, meta: { total: 0, pagina: page, por_pagina: PRODUTOS_POR_PAGINA, has_more: false } });
  }

  const supabase = await createClient();

  let q = supabase
    .from("catalog_products")
    .select(COLUNAS_DO_PRODUTO, paginado ? { count: "exact" } : undefined)
    .eq("organization_id", authz.org.orgId);

  // Search-term sanitization (commas, parentheses, `%`, punctuation-only terms)
  // lives in `filtroDaBuscaDoCatalogo`, the same helper used by the UI.
  if (filter) q = q.or(filter);

  q = q.order("ativo", { ascending: false }).order("nome").order("id");
  const { data, error, count } = paginado ? await q.range(...intervaloDaPagina(page)) : await q.limit(500);

  if (paginado && error?.code === FAIXA_ALEM_DO_FIM) {
    // PostgREST returns 416, not an empty list, for a page beyond the last.
    // Include the total so callers can return to a page that exists.
    let countQuery = supabase
      .from("catalog_products")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", authz.org.orgId);
    if (filter) countQuery = countQuery.or(filter);
    const { count: currentCount } = await countQuery;
    return ok([], {
      requestId,
      meta: { total: currentCount ?? null, pagina: page, por_pagina: PRODUTOS_POR_PAGINA, has_more: false },
    });
  }
  if (error) return fail("internal_error", "Error listing the products.", 500, { requestId });
  if (!paginado) return ok(data ?? [], { requestId });
  const total = count ?? null;
  return ok(data ?? [], {
    requestId,
    meta: {
      total,
      pagina: page,
      por_pagina: PRODUTOS_POR_PAGINA,
      has_more: total !== null && page * PRODUTOS_POR_PAGINA < total,
    },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = produtoCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  if (
    parsed.data.capacidade &&
    !(await capacidadesDaOrganizacao(supabase, authz.org.orgId)).includes("capacidade_do_produto")
  ) {
    return fail("validation_failed", t("Product capacity is turned off for this company."), 422, { requestId });
  }

  // Currency comes from the organization, never the request body — see `moedaDaOrganizacao()`.
  const moeda = await moedaDaOrganizacao(supabase, authz.org.orgId);

  // `fotos` contains input URLs and is NOT a column: remove it before insert,
  // just as currency is removed before any decisions.
  const { fotos, ...fields } = parsed.data;
  const urls = fotos ?? [];

  /**
   * The bucket path is `<org>/<produto>/<uuid>.<ext>`, so the ID must exist
   * before download. Generate it here and include it in the insert.
   */
  const productId = urls.length > 0 ? randomUUID() : undefined;
  let caminhos: string[] | undefined;
  if (productId) {
    const storedPhotos = await guardarFotosPorUrl({ orgId: authz.org.orgId, produtoId: productId, urls, t });
    if (!storedPhotos.ok) {
      // Return 422, not 500: the request body is invalid (dead link, non-photo
      // file, or over 5 MB), and the integrator supplied it.
      return fail("validation_failed", storedPhotos.motivo, 422, {
        requestId,
        details: { fotos: [storedPhotos.motivo] },
      });
    }
    caminhos = storedPhotos.caminhos;
  }

  const { data, error } = await supabase
    .from("catalog_products")
    .insert({
      ...fields,
      ...(productId ? { id: productId } : {}),
      ...(caminhos ? { fotos: caminhos } : {}),
      moeda,
      organization_id: authz.org.orgId,
      origem: "manual",
    })
    .select(COLUNAS_DO_PRODUTO)
    .single();

  if (error) {
    // The files were uploaded but the row does not exist. Without cleanup, a
    // duplicate code would leave orphaned photos in the bucket.
    if (productId && caminhos?.length) {
      await apagarDoBucket(authz.org.orgId, productId, caminhos, requestId);
    }
    // 23505 means this organization already has a product with this code.
    // Name the field in the rejection because the user entered it.
    if (error.code === "23505") {
      return fail("conflict", t("A product with that code already exists."), 409, { requestId });
    }
    return fail("internal_error", "Error saving the product.", 500, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.created",
    resourceType: "catalog_products",
    resourceId: (data as unknown as { id: string }).id,
    requestId,
  });

  return ok(data, { requestId, status: 201 });
}
