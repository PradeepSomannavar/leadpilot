import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/media — upload outbound (multipart).
 * Storage-first: upload to the whatsapp-media bucket;
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { extFromMime, MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import { validateOutboundMedia } from "@/lib/messaging/media/upload-validation";
import { transcodificarNotaDeVoz } from "@/lib/messaging/media/voice-transcode";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: conversationId } = await ctx.params;

  // Spec 13 §4: writes require agent+ (viewer is read-only). This was the ONLY
  // write route under conversations/[id]/* without the gate — and since the SELECT policy allows …
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "conversation_media",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  // This route accepts Bearer (PUBLIC_PATHS): requests not counted here are
  // not counted anywhere — same limit used by sibling routes …
  const writeLimit = await tetoDeEscritaDoToken(authz, "conversation_media", requestId);
  if (writeLimit) return writeLimit;
  // The token branch has no user language, so use the product default.
  const t = (text: string) => traduzir(text, authz.idioma ?? IDIOMA_PADRAO);
  const activeOrg = { orgId: authz.organizationId };
  // Get the client from `authz`, not `createClient()`: the token branch has NO
  // session cookie, so a session client would be anonymous and RLS would return …
  const supabase = authz.supabase;

  // RLS (in the session branch) plus an explicit filter: the conversation must belong to the active organization.
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", t("Error validating conversation."), 500, { requestId });
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // DoS guard: the body never exceeds the limit, even without Content-Length.
  // Allow 1 MB for multipart overhead; file.size remains the authoritative check.
  const boundedBody = await lerCorpoComTeto(req, MAX_MEDIA_BYTES + 1_048_576, {
    requestId,
    idioma: authz.idioma ?? IDIOMA_PADRAO,
    acimaDoTeto: t("File over 50MB."),
  });
  if (!boundedBody.ok) return boundedBody.response;
  const form = await boundedBody.corpo.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return fail("validation_failed", t("'file' field (multipart) is required."), 422, { requestId });
  }

  const mime = file.type || "application/octet-stream";
  const verdict = validateOutboundMedia(mime, file.size);
  if (!verdict.ok) {
    const status = verdict.code === "payload_too_large" ? 413 : verdict.code === "unsupported_media_type" ? 415 : 422;
    return fail(verdict.code, verdict.message, status, { requestId });
  }

  // The composer recorder marker (F2): "this is a voice note." Only then is
  // iPhone AAC converted to opus; an m4a uploaded by token stays untouched.
  const voiceNoteMarker = z.literal("1").nullable().safeParse(form?.get("nota_de_voz") ?? null);
  if (!voiceNoteMarker.success) {
    return fail("validation_failed", t("Invalid 'nota_de_voz' field."), 422, { requestId });
  }
  const isVoiceNote = voiceNoteMarker.data === "1";

  const rawBuffer = Buffer.from(await file.arrayBuffer());

  // Voice notes recorded in the browser are `webm` (Chrome does not record ogg),
  // which the official channel accepts and then rejects — `131053 Media upload error`, which …
  const audio = await transcodificarNotaDeVoz({ buffer: rawBuffer, mime, notaDeVoz: isVoiceNote });
  const finalMime = audio.mime;
  const buffer = audio.buffer;

  const storagePath = `${activeOrg.orgId}/${conversationId}/out-${randomUUID()}.${extFromMime(finalMime)}`;
  const admin = createAdminClient();
  const { error: uploadError } = await admin.storage
    .from("whatsapp-media")
    .upload(storagePath, buffer, { contentType: finalMime, upsert: false });
  if (uploadError) {
    console.error("[conversations.media] upload failed", uploadError.message);
    return fail("internal_error", t("Error uploading the file."), 500, { requestId });
  }

  return ok(
    {
      storage_path: storagePath,
      // The filename chosen by the user (#4457). The path above is intentionally random;
      media_filename: nomeDeArquivoLimpo(file.name),
      // The mime and size of the file that WAS STORED, not the ones that arrived.
      media_mime: finalMime,
      media_size_bytes: buffer.length,
      kind: verdict.kind,
    },
    { requestId },
  );
}
