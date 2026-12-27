import { z } from "zod";
import { projectDerivedMediaInHistory } from "@/lib/mcp/media-derived-read";

import {
  listConversationsHandler,
  getConversationHandler,
} from "@/app/api/v1/conversations/_handler";
import { listMessagesHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { createDraft, MAX_WINDOW_HOURS, MAX_TEXT_LENGTH } from "@/lib/inbox/draft-suggested";
import { MEDIA_LINK_TTL_S } from "@/lib/messaging/media/link-temporary";
import { getQueuePositions } from "@/lib/routing/queue";
import { createAdminClient } from "@/lib/supabase/admin";
import { agentNamesWith } from "@/lib/users/attendant-name";
import { senderNamesWith } from "@/lib/users/who-sent-name";
import type { McpToolDefinition } from "../types";

function isInQueue(c: { comando_da_conversa?: string | null }): boolean {
  const q = c.comando_da_conversa;
  return q === "aguardando" || q === "ninguem" || q === "automatico";
}

const listInputShape = {
  contact_id: z.string().uuid().optional(),
  status: z.enum(["open", "pending", "claimed", "ai_handling", "closed", "archived"]).optional(),
  limit: z.number().int().min(1).max(50).default(10),
  cursor: z.string().optional(),
};

export const crmListConversations: McpToolDefinition<typeof listInputShape> = {
  name: "crm_list_conversations",
  description:
    "Lists CRM conversations with optional filters by contact and status. Returns a preview of the last message. Governance fields per conversation: assignee_kind ('user'|'ai'|null), assigned_to_user_id + assigned_to_user_name (only the agent's name, without email/phone), tags[], and queue_position (1-based position in the inbox queue — only when in the queue, otherwise null). In a support conversation, it returns only the conversations of this conversation's contact.",
  inputSchema: listInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    //
    const ofShift = ctx.contatoDoTurno;
    if (ofShift && input.contact_id && input.contact_id !== ofShift) {
      return { conversations: [], cursor: null, has_more: false };
    }
    const contactEffective = ofShift ?? input.contact_id;
    const result = await listConversationsHandler(
      ctx.supabase,
      {
        organization_id: ctx.organizationId,
        actor: ctx.actor,
        requestId: ctx.requestId,
      },
      {
        status: input.status ? [input.status] : undefined,
        comando: undefined,
        tag: undefined,
        modo: undefined,
        contact_id: contactEffective,
        limit: input.limit,
        cursor: input.cursor,
      },
    );
    const conversations = result.conversations;
    //
    //
    const names = await agentNamesWith(
      ctx.supabase,
      ctx.organizationId,
      conversations.map((c) => c.assigned_to_user_id),
    );
    const queueMap = conversations.some(isInQueue)
      ? await getQueuePositions(ctx.supabase, ctx.organizationId)
      : new Map<string, number>();
    return {
      conversations: conversations.map((c) => ({
        id: c.id,
        contact_id: c.contact_id,
        channel: c.channel,
        status: c.status,
        assigned_to_user_id: c.assigned_to_user_id,
        assignee_kind: c.assignee_kind,
        assigned_to_user_name: c.assigned_to_user_id
          ? (names.get(c.assigned_to_user_id) ?? null)
          : null,
        tags: c.tags ?? [],
        queue_position: queueMap.get(c.id) ?? null,
        last_message_preview: c.last_message_preview,
        last_message_at: c.last_message_at,
        unread_count: c.unread_count_for_assignee,
        is_group: c.is_group,
      })),
      cursor: result.cursor,
      has_more: result.has_more,
    };
  },
};

const getInputShape = {
  conversation_id: z.string().uuid(),
};

export const crmGetConversation: McpToolDefinition<typeof getInputShape> = {
  name: "crm_get_conversation",
  description:
    "Returns a conversation's details by UUID. Includes status, assignment, contact, last activity. Governance: assignee_kind ('user'|'ai'|null), assigned_to_user_id + assigned_to_user_name (only the name, without email/phone), tags[], and queue_position (1-based in the inbox queue — null when not in the queue). In a support conversation, it returns only conversations of this conversation's contact.",
  inputSchema: getInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    let conv: Awaited<ReturnType<typeof getConversationHandler>> | null = null;
    try {
      conv = await getConversationHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        input.conversation_id,
      );
    } catch (e: unknown) {
      if (!(e instanceof ApiError) || e.status !== 404) throw e;
      if (ctx.contatoDoTurno) {
        conv = null;
      } else {
        throw e;
      }
    }
    //
    //
    //
    if (!conv || (ctx.contatoDoTurno && conv.contact_id !== ctx.contatoDoTurno)) {
      return {
        permitido: false,
        motivo: "fora_da_conversa",
        mensagem:
          "this conversation is with another person — the conversation of a customer who isn't this conversation's isn't yours to read; carry on the conversation with whoever is talking.",
      };
    }
    const names = await agentNamesWith(ctx.supabase, ctx.organizationId, [conv.assigned_to_user_id]);
    const queue_position = isInQueue(conv)
      ? ((await getQueuePositions(ctx.supabase, ctx.organizationId)).get(conv.id) ?? null)
      : null;
    return {
      id: conv.id,
      contact_id: conv.contact_id,
      channel_session_id: conv.channel_session_id,
      channel: conv.channel,
      status: conv.status,
      assigned_to_user_id: conv.assigned_to_user_id,
      assignee_kind: conv.assignee_kind,
      assigned_to_user_name: conv.assigned_to_user_id
        ? (names.get(conv.assigned_to_user_id) ?? null)
        : null,
      tags: conv.tags ?? [],
      queue_position,
      assigned_at: conv.assigned_at,
      last_inbound_at: conv.last_inbound_at,
      last_outbound_at: conv.last_outbound_at,
      last_message_at: conv.last_message_at,
      last_message_preview: conv.last_message_preview,
      is_group: conv.is_group,
      group_chat_id: conv.group_chat_id,
      created_at: conv.created_at,
    };
  },
};

const historyInputShape = {
  conversation_id: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
};

const MEDIA_BUCKET = "whatsapp-media";

export type HistoryMedia = {
  status: "ready" | "pending" | "expired";
  signedUrl: string | null;
};

type MessageWithMedia = {
  id: string;
  media_url?: string | null;
  media_storage_path?: string | null;
  metadata?: Record<string, unknown> | null;
};

const expired = (m: MessageWithMedia) =>
  !m.media_storage_path && !m.media_url && m.metadata?.media_status === "expired";

export async function resolveHistoryMedia(
  messages: ReadonlyArray<MessageWithMedia>,
  { comLink: withLink = true }: { comLink?: boolean } = {},
): Promise<Map<string, HistoryMedia>> {
  const out = new Map<string, HistoryMedia>();
  const withMedia = messages.filter((m) => m.media_storage_path || m.media_url || expired(m));
  if (withMedia.length === 0) return out;

  const aSign: Array<{ id: string; caminho: string }> = [];
  for (const m of withMedia) {
    if (expired(m)) out.set(m.id, { status: "expired", signedUrl: null });
    else if (!m.media_storage_path) out.set(m.id, { status: "pending", signedUrl: null });
    else if (!withLink) out.set(m.id, { status: "ready", signedUrl: null });
    else aSign.push({ id: m.id, caminho: m.media_storage_path });
  }
  if (aSign.length === 0) return out;

  const storage = createAdminClient().storage.from(MEDIA_BUCKET);
  await Promise.all(
    aSign.map(async (m) => {
      try {
        const { data, error } = await storage.createSignedUrl(
          m.caminho,
          MEDIA_LINK_TTL_S,
        );
        out.set(
          m.id,
          error || !data?.signedUrl
            ? { status: "pending", signedUrl: null }
            : { status: "ready", signedUrl: data.signedUrl },
        );
      } catch {
        out.set(m.id, { status: "pending", signedUrl: null });
      }
    }),
  );
  return out;
}

export const crmGetConversationHistory: McpToolDefinition<typeof historyInputShape> = {
  name: "crm_get_conversation_history",
  description:
    "Loads a conversation's message history. Use it to give the agent context without inflating the system prompt. Each message brings sent_by_user_id and sent_by_user_name (name of the team member who sent it, when resolvable; empty for customer, AI, automation and system). In a support conversation, it returns only the history of this conversation's contact's conversation.",
  inputSchema: historyInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    //
    //
    //
    //
    //
    if (ctx.contatoDoTurno) {
      let conv: { contact_id: string | null } | null = null;
      try {
        conv = await getConversationHandler(
          ctx.supabase,
          {
            organization_id: ctx.organizationId,
            actor: ctx.actor,
            requestId: ctx.requestId,
          },
          input.conversation_id,
        );
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
        conv = null;
      }
      if (!conv || conv.contact_id !== ctx.contatoDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the history of a customer who isn't this conversation's isn't yours to read; carry on the conversation with whoever is talking.",
        };
      }
    }
    let result: Awaited<ReturnType<typeof listMessagesHandler>>;
    try {
      result = await listMessagesHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
        },
        input.conversation_id,
        { limit: input.limit, cursor: input.cursor },
      );
    } catch (e: unknown) {
      throw e;
    }
    const media = await resolveHistoryMedia(result.messages, {
      comLink: !ctx.contatoDoTurno,
    });
    //
    //
    const authors = await senderNamesWith(ctx.supabase, ctx.organizationId, result.messages);
    return {
      messages: result.messages.map((m) => ({
        id: m.id,
        direction: m.direction,
        type: m.type,
        body: m.body,
        media_url: m.media_url,
        ...projectDerivedMediaInHistory(m, ctx),
        media_mime: m.media_mime ?? null,
        media_size_bytes: m.media_size_bytes ?? null,
        media_status: media.get(m.id)?.status ?? "none",
        media_signed_url: media.get(m.id)?.signedUrl ?? null,
        sent_via: m.sent_via,
        sent_by_user_id: m.sent_by_user_id ?? null,
        sent_by_user_name: authors.get(m.id) ?? null,
        sent_at: m.sent_at,
        status: m.status,
      })),
      cursor: result.cursor,
      has_more: result.has_more,
    };
  },
};

const draftInputShape = {
  conversation_id: z
    .string()
    .uuid()
    .describe(
      "Conversation that receives the suggested text. If it doesn't exist yet, POST /api/v1/conversations/open-with-contact opens it.",
    ),
  texto: z
    .string()
    .min(1)
    .max(MAX_TEXT_LENGTH)
    .describe(
      `Suggested text for the person to review before sending. 1 to ${String(MAX_TEXT_LENGTH)} characters, the same cap as sending.`,
    ),
  origem: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .default("integracao")
    .describe(
      "Where the text came from (e.g.: 'erp'). It's what the inbox shows in the source notice.",
    ),
  expira_em_horas: z
    .number()
    .int()
    .min(1)
    .max(MAX_WINDOW_HOURS)
    .optional()
    .describe("The draft's validity window, in hours. Default 24."),
};

export const crmCreateConversationDraft: McpToolDefinition<typeof draftInputShape> = {
  name: "crm_create_conversation_draft",
  description:
    "Creates a message DRAFT for a conversation, stored on the server. NOTHING is sent: the person handling it opens the conversation with the text already in the field and the source notice, and only their click sends it. Use it when the message needs to come from a PERSON, but the text comes from another system (overdue charge, missing document, form to resend). Returns draft_id and the URL /app/inbox?id=<conversation>&rascunho=<draft_id>.",
  inputSchema: draftInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const draft = await createDraft(ctx.supabase, {
      organizationId: ctx.organizationId,
      conversationId: input.conversation_id,
      texto: input.texto,
      origem: input.origem,
      expiraEmHoras: input.expira_em_horas,
      apiTokenId: ctx.apiTokenId,
    });
    if (!draft.ok) {
      throw new Error(
        draft.motivo === "conversa_nao_encontrada"
          ? "Conversation not found in this organization."
          : draft.motivo === "origem_invalida"
            ? "Invalid draft source."
            : "Invalid draft text.",
      );
    }
    await audit({
      action: "conversation.draft_created",
      actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "conversation",
      resourceId: input.conversation_id,
      requestId: ctx.requestId,
      metadata: { draft_id: draft.draftId, origem: input.origem, via: "mcp" },
    });
    return { draft_id: draft.draftId, url: draft.url };
  },
};
