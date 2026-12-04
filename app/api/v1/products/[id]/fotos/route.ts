import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/products/:id/fotos — uploads ONE photo (multipart `file`) and appends it.
 * PUT  /api/v1/products/:id/fotos — `{ fotos: string[] }`: reorders and removes photos.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import {
  BUCKET_DAS_FOTOS,
  conferirNovaOrdem,
  extensaoDe,
  farejarTipo,
  MAXIMO_DE_FOTOS,
  TAMANHO_MAXIMO_DA_FOTO,
} from "@/lib/catalogo/fotos";
import { apagarDoBucket } from "@/lib/catalogo/fotos-no-bucket";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const photoOrderSchema = z.object({ fotos: z.array(z.string().min(1).max(300)).max(MAXIMO_DE_FOTOS) });

/** Currently stored photos, read in the user's session (RLS + organization from the cookie). */
async function readCurrentPhotos(orgId: string, id: string): Promise<string[] | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("catalog_products")
    .select("fotos")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  return data ? ((data as { fotos: string[] | null }).fotos ?? []) : null;
}

async function savePhotos(orgId: string, id: string, photos: string[]): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("catalog_products")
    .update({ fotos: photos })
    .eq("organization_id", orgId)
    .eq("id", id)
    .select("id")
    .maybeSingle();
  return !error && data !== null;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;
  const { id } = await params;

  const currentPhotos = await readCurrentPhotos(orgId, id);
  if (currentPhotos === null) return fail("not_found", t("Product not found."), 404, { requestId });
  if (currentPhotos.length >= MAXIMO_DE_FOTOS) {
    return fail("validation_failed", t("Each product can have up to 5 photos."), 422, { requestId });
  }

  // The limit also applies when the upload declares no size; file.size below
  // is still the authoritative check for the photo.
  const body = await readSizeLimitedBody(req, TAMANHO_MAXIMO_DA_FOTO + 1_048_576, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The photo must be up to 5 MB."),
  });
  if (!body.ok) return body.response;
  const form = await body.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("'file' field (multipart) is required."), 422, { requestId });
  }
  if (file.size > TAMANHO_MAXIMO_DA_FOTO) {
    return fail("payload_too_large", t("The photo must be up to 5 MB."), 413, { requestId });
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = farejarTipo(bytes);
  if (!mimeType) {
    return fail("unsupported_media_type", t("The photo must be JPG or PNG."), 415, {
      requestId,
      details: { content_type_declarado: file.type || null },
    });
  }

  const path = `${orgId}/${id}/${randomUUID()}.${extensaoDe(mimeType)}`;
  const { error: uploadError } = await createAdminClient()
    .storage.from(BUCKET_DAS_FOTOS)
    .upload(path, bytes, { contentType: mimeType, upsert: false });
  if (uploadError) {
    logger.error("[produtos/fotos] upload falhou", { detalhe: uploadError.message, requestId });
    return fail("internal_error", "Error uploading the photo.", 500, { requestId });
  }

  // ponytail: read and write without a lock — simultaneous uploads to the
  // SAME product can lose one path and leave its file orphaned in the bucket.
  const photos = [...currentPhotos, path];
  if (!(await savePhotos(orgId, id, photos))) {
    await apagarDoBucket(orgId, id, [path], requestId);
    return fail("internal_error", "Error saving the photo.", 500, { requestId });
  }

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.photo_added",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  return ok({ fotos: photos }, { requestId });
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "catalog_products" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const orgId = authz.org.orgId;
  const { id } = await params;

  const parsed = photoOrderSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const currentPhotos = await readCurrentPhotos(orgId, id);
  if (currentPhotos === null) return fail("not_found", t("Product not found."), 404, { requestId });

  const orderCheck = conferirNovaOrdem(currentPhotos, parsed.data.fotos);
  if (!orderCheck.ok) {
    // The UI is stale (another tab made changes), or the body was forged.
    return fail("conflict", t("The photos changed. Reload the page."), 409, { requestId });
  }

  if (!(await savePhotos(orgId, id, parsed.data.fotos))) {
    return fail("internal_error", "Error saving the photos.", 500, { requestId });
  }
  await apagarDoBucket(orgId, id, orderCheck.removidas, requestId);

  await audit({
    organizationId: orgId,
    actorUserId: authz.user.id,
    action: "catalog_product.photos_updated",
    resourceType: "catalog_products",
    resourceId: id,
    requestId,
  });

  return ok({ fotos: parsed.data.fotos }, { requestId });
}
