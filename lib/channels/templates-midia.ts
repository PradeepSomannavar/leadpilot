import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { extensionOf, sniffType, looksLikeSvg } from "@/lib/branding/logo-arquivo";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const VALIDADE_SEGUNDOS = 7 * 24 * 60 * 60;

const TIPOS = new Set(["image/jpeg", "image/png"]);
const TAMANHO_MAX = 5 * 1024 * 1024;

export async function uploadHeaderImage(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "channel_templates" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (text: string) => translate(text, user.idioma);

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("'file' field (multipart) is required."), 422, { requestId });
  }

  if (file.size > TAMANHO_MAX) {
    return fail("payload_too_large", t("The image must be under 5 MB."), 413, { requestId });
  }

  const mime = file.type || "application/octet-stream";
  if (!TIPOS.has(mime)) {
    return fail("unsupported_media_type", t("The header accepts a JPG or PNG image."), 415, { requestId });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const typeReal = sniffType(bytes);
  if (!typeReal || !TIPOS.has(typeReal)) {
    if (looksLikeSvg(bytes)) {
      return fail(
        "unsupported_media_type",
        t("SVG files aren't accepted. The header accepts a JPG or PNG image."),
        415,
        { requestId },
      );
    }
    return fail(
      "unsupported_media_type",
      t("The header accepts a valid JPG or PNG image."),
      415,
      { requestId },
    );
  }

  const ext = extensionOf(typeReal);
  const caminho = `${org.orgId}/templates/${randomUUID()}.${ext}`;
  const admin = createAdminClient();

  const { error: errorUp } = await admin.storage
    .from("whatsapp-media")
    .upload(caminho, Buffer.from(bytes), { contentType: typeReal, upsert: false });
  if (errorUp) {
    logger.error("[templates/media] upload falhou", { detail: errorUp.message, requestId });
    return fail("internal_error", "Error uploading the image.", 500, { requestId });
  }

  const { data: signed, error: errorUrl } = await admin.storage
    .from("whatsapp-media")
    .createSignedUrl(caminho, VALIDADE_SEGUNDOS);
  if (errorUrl || !signed?.signedUrl) {
    logger.error("[templates/media] assinatura falhou", {
      detail: errorUrl?.message ?? "sem url",
      requestId,
    });
    return fail("internal_error", "Error preparing the image link.", 500, { requestId });
  }

  return ok({ url: signed.signedUrl, path: caminho }, { requestId });
}
