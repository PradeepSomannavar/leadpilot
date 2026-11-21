/** A IMAGEM DO CABEÇALHO de uma definição aprovada — a lógica, uma vez só. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { extensaoDe, farejarTipo, pareceSvg } from "@/lib/branding/logo-arquivo";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

/** A revisão leva até 24h; a margem tem de caber num feriado. */
const VALIDADE_SEGUNDOS = 7 * 24 * 60 * 60;

/** Só imagem, e só os formatos que a plataforma aceita no cabeçalho. */
const TIPOS = new Set(["image/jpeg", "image/png"]);
const TAMANHO_MAX = 5 * 1024 * 1024;

/** O handler das rotas de mídia do cabeçalho (parceiro e canal oficial). */
export async function subirImagemDoCabecalho(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("agent", { requestId, resource: "channel_templates" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);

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
  const tipoReal = farejarTipo(bytes);
  if (!tipoReal || !TIPOS.has(tipoReal)) {
    if (pareceSvg(bytes)) {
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

  const ext = extensaoDe(tipoReal);
  const caminho = `${org.orgId}/templates/${randomUUID()}.${ext}`;
  const admin = createAdminClient();

  const { error: erroUp } = await admin.storage
    .from("whatsapp-media")
    .upload(caminho, Buffer.from(bytes), { contentType: tipoReal, upsert: false });
  if (erroUp) {
    logger.error("[templates/media] upload falhou", { detail: erroUp.message, requestId });
    return fail("internal_error", "Error uploading the image.", 500, { requestId });
  }

  const { data: assinada, error: erroUrl } = await admin.storage
    .from("whatsapp-media")
    .createSignedUrl(caminho, VALIDADE_SEGUNDOS);
  if (erroUrl || !assinada?.signedUrl) {
    logger.error("[templates/media] assinatura falhou", {
      detail: erroUrl?.message ?? "sem url",
      requestId,
    });
    return fail("internal_error", "Error preparing the image link.", 500, { requestId });
  }

  return ok({ url: assinada.signedUrl, path: caminho }, { requestId });
}
