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
  RANGE_PAST_END,
  catalogSearchFilter,
  pageRange,
  requestedPage,
  PRODUCTS_PER_PAGE,
} from "@/lib/catalog/screen-search";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { storePhotosByUrl } from "@/lib/catalog/photos-by-url";
import { deleteFromBucket } from "@/lib/catalog/photos-in-bucket";
import { organizationCapabilities } from "@/lib/organization/capabilities";
import { productCreateSchema } from "@/lib/schemas/products";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const PRODUCT_DB_COLUMNS =
  "id, code, name, description, brand, category, capacity, price_cents, currency, cost_cents, " +
  "tracks_inventory, quantity, is_active, source, image_url, photos, updated_at";

interface ProductDbRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  brand: string | null;
  category: string | null;
  capacity: string | null;
  price_cents: number;
  currency: string;
  cost_cents: number | null;
  tracks_inventory: boolean;
  quantity: number;
  is_active: boolean;
  source: string;
  image_url: string | null;
  photos: string[] | null;
  updated_at: string;
}

function mapProductRow(row: ProductDbRow) {
  return {
    id: row.id,
    codigo: row.code,
    nome: row.name,
    descricao: row.description,
    marca: row.brand,
    categoria: row.category,
    capacidade: row.capacity,
    preco_cents: row.price_cents,
    moeda: row.currency,
    custo_cents: row.cost_cents,
    controla_estoque: row.tracks_inventory,
    quantidade: row.quantity,
    ativo: row.is_active,
    origem: row.source,
    imagem_url: row.image_url,
    fotos: row.photos ?? [],
    updated_at: row.updated_at,
  };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;

  const params = req.nextUrl.searchParams;
  const filter = catalogSearchFilter(params.get("busca"));
  // Pagination is OPTIONAL: without `pagina`, return the usual response (up to
  // 500 rows, without `meta`) because the proposal product picker uses this route.
  const requestedPageValue = requestedPage(params.get("pagina"));
  const paginado = requestedPageValue !== null;
  const page = requestedPageValue ?? 1;

  // Search terms below the minimum (`"c"`, `", ,"`, `"()"`) are NOT sent to the
  // database and return an empty list, matching contact search behavior.
  if (filter === null && (params.get("busca")?.trim() ?? "") !== "") {
    if (!paginado) return ok([], { requestId });
    return ok([], { requestId, meta: { total: 0, pagina: page, por_pagina: PRODUCTS_PER_PAGE, has_more: false } });
  }

  const supabase = await createClient();

  let q = supabase
    .from("catalog_products")
    .select(PRODUCT_DB_COLUMNS, paginado ? { count: "exact" } : undefined)
    .eq("organization_id", authz.org.orgId);

  // Search-term sanitization (commas, parentheses, `%`, punctuation-only terms)
  // lives in `filtroDaBuscaDoCatalogo`, the same helper used by the UI.
  if (filter) q = q.or(filter);

  q = q.order("is_active", { ascending: false }).order("name").order("id");
  const { data, error, count } = paginado ? await q.range(...pageRange(page)) : await q.limit(500);

  if (paginado && error?.code === RANGE_PAST_END) {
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
      meta: { total: currentCount ?? null, pagina: page, por_pagina: PRODUCTS_PER_PAGE, has_more: false },
    });
  }
  if (error) return fail("internal_error", "Error listing the products.", 500, { requestId });
  const products = ((data ?? []) as unknown as ProductDbRow[]).map(mapProductRow);
  if (!paginado) return ok(products, { requestId });
  const total = count ?? null;
  return ok(products, {
    requestId,
    meta: {
      total,
      pagina: page,
      por_pagina: PRODUCTS_PER_PAGE,
      has_more: total !== null && page * PRODUCTS_PER_PAGE < total,
    },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = productCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();
  if (
    parsed.data.capacidade &&
    !(await organizationCapabilities(supabase, authz.org.orgId)).includes("capacidade_do_produto")
  ) {
    return fail("validation_failed", t("Product capacity is turned off for this company."), 422, { requestId });
  }

  // Currency comes from the organization, never the request body — see `moedaDaOrganizacao()`.
  const moeda = await organizationCurrency(supabase, authz.org.orgId);

  // `fotos` contains input URLs and is NOT a column: remove it before insert,
  // just as currency is removed before any decisions.
  const {
    fotos,
    codigo,
    nome,
    descricao,
    marca,
    categoria,
    capacidade,
    preco_cents,
    custo_cents,
    controla_estoque,
    quantidade,
    ativo,
    imagem_url,
  } = parsed.data;
  const urls = fotos ?? [];

  /**
   * The bucket path is `<org>/<produto>/<uuid>.<ext>`, so the ID must exist
   * before download. Generate it here and include it in the insert.
   */
  const productId = urls.length > 0 ? randomUUID() : undefined;
  let caminhos: string[] | undefined;
  if (productId) {
    const storedPhotos = await storePhotosByUrl({ orgId: authz.org.orgId, produtoId: productId, urls, t });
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
      code: codigo,
      name: nome,
      ...(descricao !== undefined ? { description: descricao } : {}),
      ...(marca !== undefined ? { brand: marca } : {}),
      ...(categoria !== undefined ? { category: categoria } : {}),
      ...(capacidade !== undefined ? { capacity: capacidade } : {}),
      price_cents: preco_cents,
      ...(custo_cents !== undefined ? { cost_cents: custo_cents } : {}),
      tracks_inventory: controla_estoque,
      quantity: quantidade,
      is_active: ativo,
      ...(imagem_url !== undefined ? { image_url: imagem_url } : {}),
      ...(productId ? { id: productId } : {}),
      ...(caminhos ? { photos: caminhos } : {}),
      currency: moeda,
      organization_id: authz.org.orgId,
      source: "manual",
    })
    .select(PRODUCT_DB_COLUMNS)
    .single();

  if (error) {
    // The files were uploaded but the row does not exist. Without cleanup, a
    // duplicate code would leave orphaned photos in the bucket.
    if (productId && caminhos?.length) {
      await deleteFromBucket(authz.org.orgId, productId, caminhos, requestId);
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

  return ok(mapProductRow(data as unknown as ProductDbRow), { requestId, status: 201 });
}
