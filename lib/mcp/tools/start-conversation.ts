/**
 * MCP write tool — crm_start_conversation_and_send (Spec 11 §3.2, lacuna do
 * cold-start externo).
 */
import { createHash } from "node:crypto";
import { z } from "zod";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { encontrarContatoPorTelefone } from "@/lib/channels/contato-por-telefone";
import { sendMessageSchema } from "@/lib/schemas/messaging";
import { depsDoRitmo, registrarEnvioPorToken, segurarEnvioPorToken } from "@/lib/messaging/ritmo-do-envio-por-token";
import { createAdminClient } from "@/lib/supabase/admin";
import type { McpToolDefinition } from "../types";

const ENDPOINT_TAG = "mcp:crm_start_conversation_and_send";

const inputShape = {
  /** O ganho central desta tool: quem chama ESCOLHE o canal, sem auto-seleção. */
  channel_session_id: z
    .string()
    .uuid()
    .describe("Channel session the message goes out from. Required — this tool exists to let the caller choose, unlike creating a contact on the screen, which picks any WORKING channel."),
  contact_id: z.string().uuid().optional(),
  phone_number: z
    .string()
    .min(8)
    .max(32)
    .optional()
    .describe("Used to find an existing contact by the spellings of the number, or create a new one if none matches."),
  name: z.string().trim().min(1).max(200).optional().describe("Contact's name, used only if a new profile is created."),
  body: z.string().min(1).max(4096).optional(),
  media_url: z.string().url().optional(),
  media_mime: z.string().optional(),
  type: z
    .enum(["text", "image", "audio", "document", "sticker", "video", "location", "contact"])
    .optional()
    .default("text"),
  idempotency_key: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe("Deduplication key (24h TTL). Recommended run_id+step."),
};

function hashRequest(input: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

export const crmStartConversationAndSend: McpToolDefinition<typeof inputShape> = {
  name: "crm_start_conversation_and_send",
  description:
    "Opens a NEW conversation (or reopens the existing one) with a contact — existing via `contact_id`, or new/found by phone via `phone_number` — on a SPECIFIC channel chosen in `channel_session_id`, and sends the first message. Use it to start contact with a lead that doesn't have a conversation yet (e.g.: prospecting automation). To reply in a conversation that already exists, use `crm_send_whatsapp_message`. Provide `idempotency_key` to avoid opening the conversation and sending the message twice on a retry (TTL 24h).",
  inputSchema: inputShape,
  category: "write",
  requiresRole: "manager",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    if (!input.contact_id && !input.phone_number?.trim()) {
      throw new Error("Informe contact_id ou phone_number.");
    }

    // A mensagem é validada ANTES de abrir: depois de aberta, um corpo
    // inválido deixaria nascer uma conversa vazia.
    const messageLocal = sendMessageSchema.parse({
      conversation_id: "00000000-0000-0000-0000-000000000000",
      type: input.type,
      body: input.body,
      media_url: input.media_url,
      media_mime: input.media_mime,
    });

    // Abrir conversa com pessoal é escrita para fora da operação (spec 21,
    // etapa 12):
    let candidate: string | null = input.contact_id ?? null;
    if (!candidate && input.phone_number?.trim()) {
      const found = await encontrarContatoPorTelefone(
        ctx.supabase,
        ctx.organizationId,
        input.phone_number.trim(),
      );
      candidate = found?.id ?? null;
    }
    if (candidate) {
      const { data: target } = await ctx.supabase
        .from("contacts")
        .select("is_personal")
        .eq("organization_id", ctx.organizationId)
        .eq("id", candidate)
        .maybeSingle();
      if ((target as { is_personal?: boolean } | null)?.is_personal === true) {
        return {
          permitido: false,
          motivo: "contato_pessoal",
          mensagem:
            "this contact was marked as personal — they're outside the operation: don't open a conversation or send them anything.",
        };
      }
    }

    const requestHash = hashRequest({
      channel_session_id: input.channel_session_id,
      contact_id: input.contact_id,
      phone_number: input.phone_number,
      body: input.body,
      media_url: input.media_url,
      type: input.type,
    });

    if (input.idempotency_key) {
      const { data: cached } = await ctx.supabase
        .from("idempotency_keys")
        .select("response_body")
        .eq("organization_id", ctx.organizationId)
        .eq("endpoint", ENDPOINT_TAG)
        .eq("key", input.idempotency_key)
        .maybeSingle();
      if (cached) {
        return {
          ...(cached.response_body as Record<string, unknown>),
          deduplicated: true,
        };
      }
    }

    // Freio anti-ban do número (#1491): aplicar ANTES de criar ou reabrir a conversa.
    const pacing = await depsDoRitmo(createAdminClient());
    const reserved = await segurarEnvioPorToken(pacing, {
      organizationId: ctx.organizationId,
      channelSessionId: input.channel_session_id,
      requestId: ctx.requestId,
    });

    // Referencia a mesma origem autorizada que `open-with-contact` usa —
    // fn_service_begin decide reaproveitar a conversa aberta ou criar uma.
    const opened = await openSharedContactConversation(ctx.supabase, ctx.organizationId, {
      channel_session_id: input.channel_session_id,
      contact_id: input.contact_id,
      phone_number: input.phone_number,
      name: input.name,
    });

    const parsed = { ...messageLocal, conversation_id: opened.conversation_id };

    const message = await sendMessageHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      parsed,
    );
    await registrarEnvioPorToken(pacing, ctx.organizationId, reserved, message.status);

    const response = {
      contact_id: opened.contact_id,
      conversation_id: opened.conversation_id,
      message_id: message.id,
      status: message.status,
      external_id: message.external_id,
      sent_at: message.sent_at,
    };

    if (input.idempotency_key) {
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await ctx.supabase
        .from("idempotency_keys")
        .insert({
          organization_id: ctx.organizationId,
          endpoint: ENDPOINT_TAG,
          key: input.idempotency_key,
          request_hash: requestHash,
          response_body: response,
          status_code: 200,
          expires_at: expiresAt,
        })
        .then(({ error }) => {
          if (error && error.code !== "23505") {
            console.error(
              "[mcp.start_conversation_and_send] idempotency cache failed",
              error.message,
            );
          }
        });
    }

    return response;
  },
};
