import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/conversations/[id]/notes — lists internal conversation notes (never sent to WhatsApp).
 * POST /api/v1/conversations/[id]/notes — creates an internal note (author = user.id, organization from authz).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  idsDeMencaoEstrutural,
  mencaoAtingeUsuario,
  textoLegivelDeMencao,
  tokensDeMencao,
} from "@/lib/notifications/mentions";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { createNoteSchema } from "@/lib/schemas/notes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";
// The three attachment columns (migration 0483) are included in BOTH paths:
const COLS =
  "id, conversation_id, body, created_by_user_id, created_by_name, created_at, media_storage_path, media_mime, media_size_bytes, media_expired_at, media_retention_days";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversation_notes" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;
  const { id } = await params;

  const supabase = await createClient();
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const { data, error } = await supabase
    .from("conversation_notes")
    .select(COLS)
    .eq("conversation_id", id)
    .eq("organization_id", org.orgId)
    .order("created_at", { ascending: true });
  if (error) return fail("internal_error", "Error listing notes.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversation_notes" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const supabase = await createClient();
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const raw = await req.json().catch(() => null);
  const parsed = createNoteSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  // `anexo` is the trio just returned by the upload route.
  const attachment = parsed.data.anexo;
  if (attachment && !isMediaPathOwnedBy(attachment.storage_path, org.orgId, id)) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: { anexo: ["attachment outside this conversation."] },
    });
  }

  const { data, error } = await supabase
    .from("conversation_notes")
    .insert({
      organization_id: org.orgId,
      conversation_id: id,
      body: parsed.data.body,
      created_by_user_id: user.id,
      created_by_name: user.full_name ?? null,
      ...(attachment
        ? {
            media_storage_path: attachment.storage_path,
            media_mime: attachment.media_mime,
            media_size_bytes: attachment.media_size_bytes,
          }
        : {}),
    })
    .select(COLS)
    .single();
  if (error || !data) return fail("internal_error", "Error creating note.", 500, { requestId });

  void audit({
    action: "conversation.note_added",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "conversation_note",
    resourceId: data.id,
    requestId,
    metadata: { conversation_id: id },
  });
  void emitNoteMentions({
    organizationId: org.orgId,
    conversationId: id,
    body: parsed.data.body,
    fromUserId: user.id,
  });
  return ok(data, { requestId, status: 201 });
}

async function emitNoteMentions(input: {
  organizationId: string;
  conversationId: string;
  body: string;
  fromUserId: string;
}): Promise<void> {
  // TWO paths, and their order matters: STRUCTURAL mentions (saved by the
  // #2372 autocomplete) carry the ID in the body, so they do not depend on …
  const structuralMentions = new Set(idsDeMencaoEstrutural(input.body));
  const textualMentions = tokensDeMencao(input.body);
  if (structuralMentions.size === 0 && textualMentions.length === 0) return;
  const admin = createAdminClient();
  const { data: members } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", input.organizationId)
    .is("revoked_at", null);
  const memberIds = ((members ?? []) as Array<{ user_id: string }>).map((member) => member.user_id).filter((memberId) => memberId !== input.fromUserId);
  // Make it readable BEFORE truncating: cutting the raw body could leave half
  // a token (`…(mencao:2f9c`) and the UI would show the debris.
  const preview = textoLegivelDeMencao(input.body.trim()).slice(0, 140);

  const emit = (userId: string) =>
    admin.rpc("emit_event", {
      p_event_type: "user.mentioned",
      p_entity_kind: "conversation_note",
      p_entity_id: input.conversationId,
      p_payload: {
        conversation_id: input.conversationId,
        to_user_id: userId,
        from_user_id: input.fromUserId,
        body_preview: preview,
      },
      p_metadata: {},
      p_organization_id: input.organizationId,
    });

  await Promise.all(
    memberIds.map(async (userId) => {
      // Structural: `userId` came from this organization's membership, so the
      // ID in the body can only refer to someone here — no auth lookup or name check …
      if (structuralMentions.has(userId.toLowerCase())) {
        await emit(userId);
        return;
      }
      if (textualMentions.length === 0) return;
      const { data: userResult } = await admin.auth.admin.getUserById(userId);
      const mentionedUser = userResult?.user;
      if (!mentionedUser?.email) return;
      const fullName =
        (typeof mentionedUser.user_metadata?.full_name === "string"
          ? mentionedUser.user_metadata.full_name
          : null) ?? null;
      if (
        !mencaoAtingeUsuario(input.body, {
          id: userId,
          email: mentionedUser.email,
          full_name: fullName,
        })
      )
        return;
      await emit(userId);
    }),
  );
}
