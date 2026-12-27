import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/products/:id — changes only the supplied fields.
 * DELETE /api/v1/products/:id — removes the product from the catalog.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { removeCatalogPresentationAudio } from "@/lib/catalog/presentation-in-bucket";
import { deleteFromBucket } from "@/lib/catalog/photos-in-bucket";
import { storePhotosByUrl } from "@/lib/catalog/photos-by-url";
import { organizationCapabilities } from "@/lib/organization/capabilities";
import { productPatchSchema } from "@/lib/schemas/products";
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

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await params;

  const parsed = productPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  if (Object.keys(parsed.data).length === 0) {
    return fail("validation_failed", t("Nothing to change."), 422, { requestId });
  }

  // `fotos` contains input URLs, not stored values: remove it from the body
  // before updating, as in POST. The column stores paths to downloaded files.
  const { fotos, ...fields } = parsed.data;

  const supabase = await createClient();
  if (
    fields.capacidade &&
    !(await organizationCapabilities(supabase, authz.org.orgId)).includes("capacidade_do_produto")
  ) {
    return fail("validation_failed", t("Product capacity is turned off for this company."), 422, { requestId });
  }

  /**
   * This is what integrators expect ("these are this car's photos") and what
   * spreadsheet imports do when rereading the file:
   */
  let caminhos: string[] | undefined;
  let previousPhotos: string[] = [];
  if (fotos !== undefined) {
    const { data: currentProduct, error: readError } = await supabase
      .from("catalog_products")
      .select("id, photos")
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .maybeSingle();
    if (readError) return fail("internal_error", "Error saving the product.", 500, { requestId });
    if (!currentProduct) return fail("not_found", t("Product not found."), 404, { requestId });
    previousPhotos = ((currentProduct as { photos: string[] | null }).photos ?? []).slice();

    const storedPhotos = await storePhotosByUrl({ orgId: authz.org.orgId, produtoId: id, urls: fotos, t });
    if (!storedPhotos.ok) {
      return fail("validation_failed", storedPhotos.motivo, 422, {
        requestId,
        details: { fotos: [storedPhotos.motivo] },
      });
    }
    caminhos = storedPhotos.caminhos;
  }

  const dbPatch: Record<string, unknown> = {};
  if (fields.codigo !== undefined) dbPatch.code = fields.codigo;
  if (fields.nome !== undefined) dbPatch.name = fields.nome;
  if (fields.descricao !== undefined) dbPatch.description = fields.descricao;
  if (fields.marca !== undefined) dbPatch.brand = fields.marca;
  if (fields.categoria !== undefined) dbPatch.category = fields.categoria;
  if (fields.capacidade !== undefined) dbPatch.capacity = fields.capacidade;
  if (fields.preco_cents !== undefined) dbPatch.price_cents = fields.preco_cents;
  if (fields.custo_cents !== undefined) dbPatch.cost_cents = fields.custo_cents;
  if (fields.controla_estoque !== undefined) dbPatch.tracks_inventory = fields.controla_estoque;
  if (fields.quantidade !== undefined) dbPatch.quantity = fields.quantidade;
  if (fields.ativo !== undefined) dbPatch.is_active = fields.ativo;
  if (fields.imagem_url !== undefined) dbPatch.image_url = fields.imagem_url;
  if (caminhos) dbPatch.photos = caminhos;

  const { data, error } = await supabase
    .from("catalog_products")
    .update(dbPatch)
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select(PRODUCT_DB_COLUMNS)
    .maybeSingle();

  if (error) {
    // The update failed after the upload, so no row references the new files.
    if (caminhos?.length) await deleteFromBucket(authz.org.orgId, id, caminhos, requestId);
    if (error.code === "23505") {
      return fail("conflict", t("A product with that code already exists."), 409, { requestId });
    }
    return fail("internal_error", "Error saving the product.", 500, { requestId });
  }
  // `maybeSingle` returns null if RLS blocked access or the ID belongs to
  // another organization. Neither is visible to this user, so return 404.
  if (!data) {
    if (caminhos?.length) await deleteFromBucket(authz.org.orgId, id, caminhos, requestId);
    return fail("not_found", t("Product not found."), 404, { requestId });
  }

  // Remove photos omitted from the new list from the bucket, as a spreadsheet
  // reimport does after saving.
  if (caminhos) {
    const substituidas = previousPhotos.filter((c) => !caminhos!.includes(c));
    await deleteFromBucket(authz.org.orgId, id, substituidas, requestId);
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.updated",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  return ok(mapProductRow(data as unknown as ProductDbRow), { requestId });
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await params;

  const supabase = await createClient();
  // The foreign key deletes the settings, but Storage does not cascade:
  // keep the path before DELETE so permanent audio is not orphaned.
  const { data: presentation } = await supabase
    .from("catalog_product_presentations")
    .select("audio_storage_path")
    .eq("organization_id", authz.org.orgId)
    .eq("catalog_product_id", id)
    .maybeSingle();
  const { data, error } = await supabase
    .from("catalog_products")
    .delete()
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select("id, photos")
    .maybeSingle();

  if (error) return fail("internal_error", "Error removing the product.", 500, { requestId });
  if (!data) return fail("not_found", t("Product not found."), 404, { requestId });
  // Delete the photos too: this row was their only reference.
  await deleteFromBucket(authz.org.orgId, id, (data as { photos: string[] | null }).photos ?? [], requestId);
  await removeCatalogPresentationAudio(
    authz.org.orgId,
    id,
    (presentation as { audio_storage_path?: string | null } | null)?.audio_storage_path,
    requestId,
  );

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.deleted",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  return ok({ id }, { requestId });
}
