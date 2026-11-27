import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/conversations/[id]/notes/media — upload an INTERNAL NOTE ATTACHMENT
 * (issue #1863, F3).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { extFromMime, MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";
import { validateOutboundMedia } from "@/lib/messaging/media/upload-validation";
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

  // Writes require agent+ (viewer is read-only), using the same gate as the
  // sibling route that provides this capability. Browser session OR server token.
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "conversation_notes",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  // This is in PUBLIC_PATHS: Bearer reaches the handler, and the token write
  // limit is the only one counting its calls (without it, there is no …
  const writeLimit = await tetoDeEscritaDoToken(authz, "conversation_notes", requestId);
  if (writeLimit) return writeLimit;
  const t = (text: string) => traduzir(text, authz.idioma ?? IDIOMA_PADRAO);
  const activeOrg = { orgId: authz.organizationId };
  // Same reason as the sibling route: the token branch has no session cookie,
  // so a session client would be anonymous and RLS would return no rows.
  const supabase = authz.supabase;

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", t("Error validating conversation."), 500, { requestId });
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // DoS guard: the body never exceeds the limit, even without Content-Length.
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

  const buffer = Buffer.from(await file.arrayBuffer());

  const storagePath = `${activeOrg.orgId}/${conversationId}/note-${randomUUID()}.${extFromMime(mime)}`;
  const admin = createAdminClient();
  const { error: upErr } = await admin.storage
    .from("internal-media")
    .upload(storagePath, buffer, { contentType: mime, upsert: false });
  if (upErr) {
    console.error("[conversations.notes.media] upload failed", upErr.message);
    return fail("internal_error", t("Error uploading the file."), 500, { requestId });
  }

  return ok(
    {
      storage_path: storagePath,
      // The MIME type and size of the file actually STORED: what the note card
      // renders and what the LGPD export includes.
      media_mime: mime,
      media_size_bytes: buffer.length,
      kind: verdict.kind,
    },
    { requestId },
  );
}
