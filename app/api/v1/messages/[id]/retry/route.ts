/** POST /api/v1/messages/{id}/retry — sends again a message that failed, IN THE SAME ROW. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { ApiError } from "@/lib/api/types";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { estadoDaJanela } from "@/lib/channels/janela";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { reenvioDaMensagem } from "@/lib/messaging/reenvio";
import type { SendMessageInput } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface Ctx { params: Promise<{ id: string }> }

const corpoSchema = z.object({ confirmado: z.boolean().optional() });
const TETO_POR_USUARIO = 20;
const JANELA_SEGUNDOS = 60;

const COLUNAS =
  "id, organization_id, conversation_id, external_id, direction, type, status, error_code, error_message, body, media_storage_path, media_mime, media_size_bytes, reply_to_message_id, sent_via, sent_by_user_id, sent_at, metadata, updated_at";

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  // Authorization BEFORE validation: whoever can't send learns nothing
  // about the request format.
  const authz = await requireRole("agent", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const orgId = authz.org.orgId;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const { id } = await ctx.params;
  const body = corpoSchema.safeParse(await req.json().catch(() => ({})));
  if (!z.string().uuid().safeParse(id).success || !body.success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }

  const ceiling = await checkRateLimit(`mensagem-reenvio:${authz.user.id}`, TETO_POR_USUARIO, JANELA_SEGUNDOS);
  if (!ceiling.allowed) {
    return fail("rate_limited", t("Too many attempts in a row. Try again in a minute."), 429, {
      requestId,
      headers: {
        "Retry-After": String(JANELA_SEGUNDOS),
        "X-RateLimit-Limit": String(ceiling.limit),
        "X-RateLimit-Remaining": String(Math.max(0, ceiling.limit - ceiling.count)),
      },
    });
  }

  const supabase = await createClient();
  const { data: readRow, error: readError } = await supabase.from("messages").select(COLUNAS)
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (readError) return fail("internal_error", t("Error fetching message."), 500, { requestId });
  if (!readRow) return fail("not_found", t("Message not found."), 404, { requestId });

  const kind = reenvioDaMensagem(readRow, {
    userId: authz.user.id,
    podeReenviarDeOutros: roleAtLeast(authz.org.role, "manager"),
  });
  if (kind === "nenhum") {
    return fail("reenvio_indisponivel", t("This message can't be sent again."), 403, { requestId });
  }
  const confirmed = body.data.confirmado === true;
  if (kind === "confirmar" && !confirmed) {
    return fail("confirmacao_necessaria", t("Confirm before sending again."), 409, { requestId });
  }

  // The handler doesn't check the 24h window for human sends (the screen already blocks the
  // composer). Here there's no composer: this route does the check.
  const { data: conversation } = await supabase.from("conversations")
    .select("id, last_inbound_at, channel_sessions:channel_session_id(provider)")
    .eq("id", readRow.conversation_id).eq("organization_id", orgId).maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });
  const session = conversation.channel_sessions as { provider?: string | null } | null;
  if (estadoDaJanela(session?.provider, conversation.last_inbound_at, new Date()).tipo === "fechada") {
    return fail("janela_fechada", t("The 24-hour window has closed. Send an approved template or wait for the customer to write."), 422, { requestId });
  }

  const metadataWithoutReason = Object.fromEntries(
    Object.entries((readRow.metadata ?? {}) as Record<string, unknown>).filter(([k]) => k !== "queued_reason"),
  );
  const { data: travada } = await supabase.from("messages")
    .update({
      status: "queued",
      error_code: null,
      error_message: null,
      // No channel id while in flight: that's how ingestion recognizes the
      // echo of this send (and doesn't read it as a reply typed on the phone).
      external_id: null,
      metadata: metadataWithoutReason,
    })
    .eq("id", id).eq("organization_id", orgId)
    .eq("status", readRow.status).eq("updated_at", readRow.updated_at)
    .select("id, updated_at").maybeSingle();
  if (!travada) {
    return fail("reenvio_em_curso", t("This message is already being sent again."), 409, { requestId });
  }

  const input: SendMessageInput = {
    conversation_id: readRow.conversation_id,
    type: readRow.type as SendMessageInput["type"],
    body: readRow.body ?? undefined,
    media_storage_path: readRow.media_storage_path ?? undefined,
    media_mime: readRow.media_mime ?? undefined,
    media_size_bytes: readRow.media_size_bytes ?? undefined,
    reply_to_message_id: readRow.reply_to_message_id ?? undefined,
  };

  let message;
  try {
    message = await sendMessageHandler(supabase, {
      organization_id: orgId,
      actor: { type: "user", id: authz.user.id },
      requestId,
      idioma: authz.user.idioma,
      internalMessageId: id,
    }, input);
  } catch (err) {
    // Refusal BEFORE touching the row (blocked contact, personal, outside
    // quote) or unexpected error: returns the state that was read.
    await supabase.from("messages")
      .update({
        status: readRow.status,
        external_id: readRow.external_id,
        error_code: readRow.error_code,
        error_message: readRow.error_message,
        metadata: readRow.metadata,
      })
      .eq("id", id).eq("organization_id", orgId)
      .eq("status", "queued").eq("updated_at", travada.updated_at);
    if (!(err instanceof ApiError)) throw err;
    return fail(err.code, err.message, err.status, { requestId });
  }

  // Only the ACCEPTED send goes to the end of the thread: on the customer's WhatsApp it arrives
  // now.
  if (message.status !== "queued" && message.status !== "failed") {
    const now = new Date().toISOString();
    const { error: moveError } = await supabase.from("messages")
      .update({ sent_at: now })
      .eq("id", id).eq("organization_id", orgId);
    if (!moveError) message = { ...message, sent_at: now };
  }

  await audit({
    action: "message.retried",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "message",
    resourceId: id,
    requestId,
    metadata: {
      message_id: id,
      status_anterior: readRow.status,
      error_code_anterior: readRow.error_code,
      sent_at_anterior: readRow.sent_at,
      confirmado: confirmed,
      status: message.status,
    },
  });
  return ok(message, { requestId });
}
