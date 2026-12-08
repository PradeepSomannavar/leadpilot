import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * DELETE /api/v1/conversations/[id]/notes/[noteId] — deletes an internal note.
 * The note's author OR manager+ can delete it; any other agent gets 403.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, noContent } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; noteId: string }>;
}

export async function DELETE(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversation_notes" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;
  const { id, noteId } = await params;

  const supabase = await createClient();
  // Also filter by the path's conversation_id: the note must belong to the URL
  // conversation (not just the organization), otherwise `[id]` would be decorative and a note …
  const { data: note } = await supabase
    .from("conversation_notes")
    .select("created_by_user_id")
    .eq("id", noteId)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!note) return fail("not_found", t("Note not found."), 404, { requestId });

  if (note.created_by_user_id !== user.id && !roleAtLeast(org.role, "manager")) {
    return fail("forbidden", t("Only the author or manager+ can delete this note."), 403, { requestId });
  }

  const { data: deleted, error } = await supabase
    .from("conversation_notes")
    .delete()
    .eq("id", noteId)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .select("id")
    .maybeSingle();
  if (error) return fail("internal_error", "Error deleting note.", 500, { requestId });
  if (!deleted) return fail("not_found", t("Note not found."), 404, { requestId });

  void audit({
    action: "conversation.note_deleted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation_note",
    resourceId: deleted.id,
    requestId,
  });
  return noContent(requestId);
}
