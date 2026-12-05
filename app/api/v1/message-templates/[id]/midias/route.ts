import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/message-templates/:id/midias — uploads ONE media item (multipart
 * `file`):
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { camposDoUploadDeTemplateSchema, snapshotDeMidiasSchema } from "@/lib/schemas/templates";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { apagarMidiasDoTemplate } from "@/lib/templates/midias-no-bucket";
import {
  BUCKET_DAS_MIDIAS,
  MAXIMO_DE_MIDIAS,
  TAMANHO_MAXIMO_DO_AUDIO,
  type MidiaDeTemplate,
  extensaoDaMidia,
  ehMidiaDeAudio,
  farejarTipoDeMidia,
  midiaPertenceAoTemplate,
  prefixoDoTemplate,
  tetoDaMidia,
} from "@/lib/templates/midias";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  const supabase = await createClient();
  const { data: row, error: readError } = await supabase
    .from("message_templates")
    .select("owner_user_id, midias")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (readError) {
    logger.error("[message-templates/midias] falha ao ler o template", {
      requestId,
    });
    return fail("internal_error", "Error reading the template.", 500, { requestId });
  }
  if (!row) return fail("not_found", t("Template not found."), 404, { requestId });

  const { owner_user_id: owner, midias: storedMedia } = row as {
    owner_user_id: string | null;
    midias: MidiaDeTemplate[] | null;
  };
  // The current schema requires a non-null array. Data outside that contract can't
  // become an empty list and authorize an upload over another version.
  if (!snapshotDeMidiasSchema.safeParse(storedMedia).success) {
    return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });
  }
  const currentMedia = storedMedia as MidiaDeTemplate[];
  // The SAME rule as the creation POST: shared only by manager+. RLS
  // would block it anyway; this gives the clear error BEFORE uploading the file.
  if (owner === null && !roleAtLeast(org.role, "manager")) {
    return fail("forbidden", t("Only manager+ can change the shared template."), 403, { requestId });
  }
  // The ceiling here is the LARGER of the two (audio, 16 MB) plus the multipart slack:
  const body = await readSizeLimitedBody(req, TAMANHO_MAXIMO_DO_AUDIO + 1_048_576, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The media exceeded the maximum accepted size."),
  });
  if (!body.ok) return body.response;
  const form = await body.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("'file' field (multipart) is required."), 422, { requestId });
  }
  const snapshot = form?.get("midias_esperadas");
  let expected: unknown = undefined;
  if (snapshot !== null && snapshot !== undefined) {
    if (typeof snapshot !== "string") return fail("validation_failed", t("Invalid data."), 422, { requestId });
    try {
      expected = JSON.parse(snapshot) as unknown;
    } catch {
      return fail("validation_failed", t("Invalid data."), 422, { requestId });
    }
  }
  const replaceAudio = form?.get("substituir_audio");
  const fields = camposDoUploadDeTemplateSchema.safeParse({
    ...(replaceAudio === null || replaceAudio === undefined ? {} : { substituir_audio: replaceAudio }),
    ...(expected === undefined ? {} : { midias_esperadas: expected }),
  });
  if (!fields.success) return fail("validation_failed", t("Invalid data."), 422, { requestId });
  if (fields.data.midias_esperadas !== undefined && !isDeepStrictEqual(currentMedia, fields.data.midias_esperadas)) {
    return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });
  }
  const reference = fields.data.substituir_audio;
  const index = reference === undefined ? -1 : currentMedia.findIndex((m) => m.storage_path === reference);
  if (reference !== undefined && (index < 0 || currentMedia.filter((m) => m.storage_path === reference).length !== 1)) {
    return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });
  }
  const previous = index < 0 ? undefined : currentMedia[index];
  if (previous && (!midiaPertenceAoTemplate(previous.storage_path, org.orgId, id) || !ehMidiaDeAudio(previous))) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }
  if (!previous && currentMedia.length >= MAXIMO_DE_MIDIAS) {
    return fail("validation_failed", t("Each quick reply has at most 5 media items."), 422, { requestId });
  }
  const uploadedBytes = new Uint8Array(await file.arrayBuffer());
  const mediaType = farejarTipoDeMidia(uploadedBytes);
  if (!mediaType) {
    return fail(
      "unsupported_media_type",
      t("The media must be JPG, PNG or audio (OGG, MP3, AAC, AMR or WAV)."),
      415,
      {
        requestId,
        details: { content_type_declarado: file.type || null },
      },
    );
  }
  if (previous && !mediaType.startsWith("audio/")) {
    return fail("validation_failed", t("The file must be audio."), 422, { requestId });
  }
  // The ceiling belongs to the ALREADY sniffed TYPE: 5 MB for image, 16 MB for audio — the image
  // ceiling doesn't apply to audio, and that's where the difference bites.
  if (file.size > tetoDaMidia(mediaType)) {
    return fail(
      "payload_too_large",
      mediaType.startsWith("audio/")
        ? t("The audio must be up to 16 MB.")
        : t("The image must be under 5 MB."),
      413,
      { requestId },
    );
  }

  const path = `${prefixoDoTemplate(org.orgId, id)}${randomUUID()}.${extensaoDaMidia(mediaType)}`;
  const admin = createAdminClient();
  const { error: uploadError } = await admin.storage
    .from(BUCKET_DAS_MIDIAS)
    .upload(path, uploadedBytes, { contentType: mediaType, upsert: false })
    .catch(() => ({ error: { message: "upload_failed" } }));
  if (uploadError) {
    logger.error("[message-templates/midias] upload falhou", { requestId });
    return fail("internal_error", "Error uploading the media.", 500, { requestId });
  }

  const newMedia: MidiaDeTemplate = {
    storage_path: path,
    media_mime: mediaType,
    media_size_bytes: file.size,
  };
  const { data: saved, error: writeError, count } = await Promise.resolve(supabase
    .from("message_templates")
    .update({
      midias: previous ? currentMedia.map((m, i) => i === index ? newMedia : m) : [...currentMedia, newMedia],
      updated_at: new Date().toISOString(),
    }, { count: "exact" })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    // Explicit JSON.stringify: the SDK doesn't serialize objects in the eq operator.
    // JSONB equality also protects legacy clients during this write.
    .eq("midias", JSON.stringify(currentMedia))
    .select("midias")
    .maybeSingle()).catch(() => ({ data: null, error: { message: "write_failed" }, count: null }));
  if (writeError || (!saved && count !== 0)) {
    // A transport error or missing confirmation does NOT prove rollback. The UPDATE
    // may have already attached the new object:
    logger.error("[message-templates/midias] gravação não confirmada", { requestId });
    return fail("internal_error", t("We couldn't confirm the save. Reload the page before trying again."), 500, { requestId });
  }
  if (!saved) {
    // Only zero rows confirmed by PostgREST allows cleaning up our own upload.
    await apagarMidiasDoTemplate([path], requestId);
    return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });
  }

  // The previous file stays available until the new reference persists.
  if (previous) await apagarMidiasDoTemplate([previous.storage_path], requestId);

  void audit({
    action: "template.media_added",
    actorUserId: authz.user.id,
    organizationId: org.orgId,
    resourceType: "message_template",
    resourceId: id,
    requestId,
    metadata: { total: ((saved as { midias: MidiaDeTemplate[] }).midias ?? []).length, substituida: !!previous },
  });

  return ok({ midias: (saved as { midias: MidiaDeTemplate[] }).midias ?? [] }, { requestId });
}
