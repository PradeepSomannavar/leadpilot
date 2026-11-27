/**
 * GET /api/v1/conversations/[id]/notes/[noteId]/media — authenticated access to
 * media ATTACHED TO AN INTERNAL NOTE (issue #1863, F3).
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * 60 s: the note is read and dismissed. This is intentionally LOWER than the
 * message route's value (3600) — the difference between "I need to see the screenshot that …
 */
const SIGNED_URL_TTL_S = 60;

interface RouteContext {
  params: Promise<{ id: string; noteId: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversation_notes" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;
  const { id: conversationId, noteId } = await ctx.params;

  const supabase = await createClient();

  // The conversation must exist in the organization before reading any note,
  // so a note in another tenant's conversation is not reported as if the …
  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (conversationError) return fail("internal_error", t("Error fetching the conversation."), 500, { requestId });
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data: note, error } = await supabase
    .from("conversation_notes")
    .select("id, conversation_id, media_storage_path")
    .eq("id", noteId)
    .eq("conversation_id", conversationId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", t("Error fetching the note."), 500, { requestId });
  if (!note || !note.media_storage_path) {
    // A note without an attachment is not a server error; there is nothing to serve.
    return fail("not_found", t("Note has no attachment."), 404, { requestId });
  }

  const admin = createAdminClient();
  const { data: signed, error: signErr } = await admin.storage
    .from("internal-media")
    .createSignedUrl(note.media_storage_path, SIGNED_URL_TTL_S);
  if (signErr || !signed?.signedUrl) {
    console.error("[conversations.notes.media] createSignedUrl failed", signErr?.message);
    return fail("internal_error", t("Error opening the file."), 500, { requestId });
  }

  const response = comIdDaRequisicao(NextResponse.redirect(signed.signedUrl, 302), requestId);
  response.headers.set("X-Request-Id", requestId);
  // `private` because the redirect points to a signed 60-second link: caching
  // it in browser memory beyond the TTL would effectively make the short-lived link long-lived.
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
