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
import { removeCatalogPresentationAudio } from "@/lib/catalogo/apresentacao-no-bucket";
import { deleteFromBucket } from "@/lib/catalogo/fotos-no-bucket";
import { storePhotosByUrl } from "@/lib/catalogo/fotos-por-url";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { COLUNAS_DO_PRODUTO, produtoPatchSchema } from "@/lib/schemas/produtos";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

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

  const parsed = produtoPatchSchema.safeParse(await req.json().catch(() => null));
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
    !(await capacidadesDaOrganizacao(supabase, authz.org.orgId)).includes("capacidade_do_produto")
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
      .select("id, fotos")
      .eq("organization_id", authz.org.orgId)
      .eq("id", id)
      .maybeSingle();
    if (readError) return fail("internal_error", "Error saving the product.", 500, { requestId });
    if (!currentProduct) return fail("not_found", t("Product not found."), 404, { requestId });
    previousPhotos = ((currentProduct as { fotos: string[] | null }).fotos ?? []).slice();

    const storedPhotos = await storePhotosByUrl({ orgId: authz.org.orgId, produtoId: id, urls: fotos, t });
    if (!storedPhotos.ok) {
      return fail("validation_failed", storedPhotos.motivo, 422, {
        requestId,
        details: { fotos: [storedPhotos.motivo] },
      });
    }
    caminhos = storedPhotos.caminhos;
  }

  const { data, error } = await supabase
    .from("catalog_products")
    .update({ ...fields, ...(caminhos ? { fotos: caminhos } : {}) })
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .select(COLUNAS_DO_PRODUTO)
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

  return ok(data, { requestId });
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
    .select("id, fotos")
    .maybeSingle();

  if (error) return fail("internal_error", "Error removing the product.", 500, { requestId });
  if (!data) return fail("not_found", t("Product not found."), 404, { requestId });
  // Delete the photos too: this row was their only reference.
  await deleteFromBucket(authz.org.orgId, id, (data as { fotos: string[] | null }).fotos ?? [], requestId);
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
