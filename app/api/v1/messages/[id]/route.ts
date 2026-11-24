/** Editing and revoking text messages sent by the attendant themself. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  getAdapter,
  resolveSessionRef,
  transportaMensagem,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { traduzir } from "@/lib/i18n/dicionario";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { createClient } from "@/lib/supabase/server";
import { enderecoDaUltimaRecebida } from "@/lib/channels/endereco-da-ultima-recebida";

export const dynamic = "force-dynamic";

interface Ctx { params: Promise<{ id: string }> }
const textoSchema = z.object({ text: z.string().trim().min(1).max(4096) });
const JANELA_EDICAO_MS = 15 * 60 * 1000;

async function editMessage(req: NextRequest, ctx: Ctx, action: "edit" | "revoke"): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }
  const parsed = action === "edit" ? textoSchema.safeParse(await req.json().catch(() => null)) : null;
  if (parsed && !parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }

  const supabase = await createClient();
  const { data: message, error: messageError } = await supabase.from("messages")
    .select("id, organization_id, conversation_id, channel_session_id, external_id, direction, type, status, body, sent_via, sent_by_user_id, sent_at, revoked_at")
    .eq("id", id).eq("organization_id", authz.org.orgId).maybeSingle();
  if (messageError) return fail("internal_error", t("Error fetching message."), 500, { requestId });
  if (!message) return fail("not_found", t("Message not found."), 404, { requestId });

  // WhatsApp only lets the author edit their own message. The UI hides the
  // gesture from others, but this server guard stops calling the route by hand.
  if (message.direction !== "outbound" || !["user", "crm"].includes(message.sent_via)
    || message.sent_by_user_id !== authz.user.id || !message.external_id
    || message.revoked_at || !["sent", "delivered", "read"].includes(message.status)
    || (action === "edit" && message.type !== "text")) {
    return fail("forbidden", t("This message can't be changed."), 403, { requestId });
  }
  if (action === "edit" && Date.now() - new Date(message.sent_at).getTime() > JANELA_EDICAO_MS) {
    return fail("edit_window_closed", t("The time window to edit this message has ended."), 409, { requestId });
  }
  if (action === "edit" && parsed?.success && parsed.data.text === message.body) {
    return ok({ id: message.id, unchanged: true }, { requestId });
  }

  const { data: conversation, error: conversationError } = await supabase.from("conversations")
    .select("id, contact_id, is_group, channel_session_id")
    .eq("id", message.conversation_id).eq("organization_id", authz.org.orgId).maybeSingle();
  if (conversationError || !conversation || conversation.is_group || conversation.channel_session_id !== message.channel_session_id) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }
  const [{ data: session }, { data: contact }] = await Promise.all([
    supabase.from("channel_sessions").select(`${CHANNEL_SESSION_REF_COLUMNS}, archived_at`)
      .eq("id", message.channel_session_id).eq("organization_id", authz.org.orgId).maybeSingle(),
    supabase.from("contacts").select("phone_number, wa_identity, wa_lid")
      .eq("id", conversation.contact_id).eq("organization_id", authz.org.orgId).maybeSingle(),
  ]);
  // The channel decides whether it can edit: the route tests the method's presence, never
  // WHICH provider it is (invariant 1 of docs/doctrine/restricao-de-canal.md).
  const adapter = session && !session.archived_at && transportaMensagem(session.provider)
    ? getAdapter(session.provider as ChannelProvider) : null;
  const sessionRef = session ? resolveSessionRef(session as unknown as ChannelSessionRef) : null;
  if (!adapter?.editMessage || !adapter.revokeMessage || !sessionRef) {
    return fail("unsupported_channel", t("This channel doesn't allow changing messages."), 409, { requestId });
  }
  if (!adapter.isConfigured()) {
    return fail("channel_unavailable", t("WhatsApp is currently unavailable."), 503, { requestId });
  }

  // Extra-phone record: the address is that of the last inbound message (the
  // number the person wrote). The channel gate decides who has that.
  const lastInboundChatId = await enderecoDaUltimaRecebida(supabase, {
    provider: session?.provider,
    isGroup: conversation.is_group,
    organizationId: authz.org.orgId,
    conversationId: conversation.id,
    contactId: conversation.contact_id,
  });
  const target = {
    organizationId: authz.org.orgId,
    sessionRef,
    externalId: message.external_id,
    recipient: adapter.resolveRecipient({
      isGroup: false, groupChatId: null, phoneNumber: contact?.phone_number,
      waIdentity: contact?.wa_identity, waLid: contact?.wa_lid, ultimoRecebidoChatId: lastInboundChatId,
    }),
  };
  try {
    if (action === "edit" && parsed?.success) {
      await adapter.editMessage({ ...target, text: parsed.data.text });
    } else {
      await adapter.revokeMessage(target);
    }
  } catch (err) {
    if (err instanceof Error && err.message === "recipient_unavailable") {
      return fail("recipient_unavailable", t("Contact has no valid WhatsApp."), 409, { requestId });
    }
    return fail("channel_error", t("WhatsApp refused the message change."), 502, { requestId });
  }

  const update = action === "edit" && parsed?.success
    ? { body: parsed.data.text, edited_at: new Date().toISOString() }
    : { revoked_at: new Date().toISOString() };
  const { data: updated, error: updateError } = await supabase.from("messages")
    .update(update).eq("id", id).eq("organization_id", authz.org.orgId)
    .select("id, body, edited_at, revoked_at").maybeSingle();
  if (updateError || !updated) {
    return fail("internal_error", t("WhatsApp changed the message, but the CRM couldn't update the history."), 500, { requestId });
  }
  // The conversation list keeps a copy of the last preview. If this message
  // is still the last one, updating the copy avoids showing already-edited text.
  const { data: latest } = await supabase.from("messages").select("id")
    .eq("organization_id", authz.org.orgId).eq("conversation_id", message.conversation_id)
    .order("sent_at", { ascending: false }).limit(1).maybeSingle();
  if (latest?.id === id) {
    const previousPreview = previaDaMensagem(message.body, message.type);
    const newPreview = action === "edit" && parsed?.success
      ? parsed.data.text.slice(0, 280) : "This message was deleted";
    await supabase.from("conversations").update({ last_message_preview: newPreview })
      .eq("id", message.conversation_id).eq("organization_id", authz.org.orgId)
      .eq("last_message_preview", previousPreview);
  }
  await audit({
    action: action === "edit" ? "message.edited" : "message.revoked",
    actorUserId: authz.user.id, organizationId: authz.org.orgId,
    resourceType: "message", resourceId: id, requestId,
    metadata: {
      conversation_id: message.conversation_id,
      direction: message.direction,
      external_id: message.external_id,
      // THE BODY DOESN'T GO IN HERE, on purpose: `api_audit_log` is append-only, with
      // 5-year retention, and survives organization deletion — copying the
      conteudo_preservado: true,
    },
  });
  return ok(updated, { requestId });
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return editMessage(req, ctx, "edit");
}

export async function DELETE(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return editMessage(req, ctx, "revoke");
}
