/** Schemas Zod do EPIC-03 Inbox + Messaging. */
import { z } from "zod";
import { COMANDOS_DO_BANCO, type ComandoDoBanco } from "@/lib/inbox/comando-da-conversa";
import {
  MAXIMO_DE_ETIQUETAS_NO_FILTRO,
  MODOS_DE_ETIQUETA,
} from "@/lib/inbox/marcador-da-conversa";
import { PISO_DA_BUSCA, buscaValeConsulta } from "@/lib/inbox/termo-de-busca";
import { NOME_DE_ARQUIVO_MAX } from "@/lib/messaging/media/nome-de-arquivo";

export const conversationStatusSchema = z.enum([
  "open",
  "claimed",
  "ai_handling",
  "closed",
  "archived",
]);

export const conversationStatusFiltroSchema = z.enum([
  "open",
  "pending",
  "resolved",
  "claimed",
  "ai_handling",
  "closed",
  "archived",
]);

export const messageDirectionSchema = z.enum(["inbound", "outbound"]);

export const messageTypeSchema = z.enum([
  "text",
  "image",
  "audio",
  "document",
  "sticker",
  "video",
  "location",
  "contact",
  "template",
]);

export const messageStatusSchema = z.enum([
  "queued",
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
]);

const fieldsOfSending = z.object({
  conversation_id: z.string().uuid(),
  type: messageTypeSchema.default("text"),
  body: z.string().min(1).max(4096).optional(),
  media_url: z.string().url().optional(),
  media_storage_path: z.string().min(1).max(500).optional(),
  media_filename: z.string().min(1).max(NOME_DE_ARQUIVO_MAX).optional(),
  media_mime: z.string().optional(),
  media_size_bytes: z.number().int().positive().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  template_name: z.string().min(1).max(512).optional(),
  template_language: z.string().min(2).max(16).optional(),
  template_values: z.record(z.string(), z.string()).optional(),
  reply_to_message_id: z.string().uuid().optional(),
  on_behalf_of_user_id: z.string().uuid().optional(),
});

type ContentOfSending = {
  type: z.infer<typeof messageTypeSchema>;
  body?: string | undefined;
  media_url?: string | undefined;
  media_storage_path?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
};

function contentRequired(d: ContentOfSending): boolean {
  if (d.type === "contact") {
    const id = d.metadata?.shared_contact_id;
    if (typeof id === "string" && id.length > 0) return true;
    const sc = d.metadata?.shared_contact;
    if (sc && typeof sc === "object" && !Array.isArray(sc)) {
      const phone = (sc as Record<string, unknown>).phone_number;
      return typeof phone === "string" && phone.trim().length >= 8;
    }
    return false;
  }
  return !!d.body || !!d.media_url || !!d.media_storage_path;
}

export const sendMessageSchema = fieldsOfSending.refine(contentRequired, {
  message:
    "body, media_url, media_storage_path, metadata.shared_contact_id or metadata.shared_contact.phone_number required",
  path: ["body"],
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const sendMessagePorTelefoneSchema = fieldsOfSending
  .extend({
    conversation_id: z.string().uuid().optional(),
    phone_number: z.string().min(8).max(32).optional(),
  })
  .refine(contentRequired, {
    message:
      "body, media_url, media_storage_path, metadata.shared_contact_id or metadata.shared_contact.phone_number required",
    path: ["body"],
  })
  .refine((d) => !!d.conversation_id || !!d.phone_number?.trim(), {
    message: "Informe conversation_id ou phone_number.",
    path: ["phone_number"],
  });

export type SendMessagePorTelefoneInput = z.infer<typeof sendMessagePorTelefoneSchema>;

export const claimConversationSchema = z.object({
  expected_assignee: z.string().uuid().nullable().optional(),
});

export type ClaimConversationInput = z.infer<typeof claimConversationSchema>;

export const transferConversationSchema = z.object({
  to_user_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export type TransferConversationInput = z.infer<typeof transferConversationSchema>;

export const updateConversationStatusSchema = z.object({
  status: conversationStatusSchema,
});

export type UpdateConversationStatusInput = z.infer<typeof updateConversationStatusSchema>;

export const conversationTagSchema = z.string().trim().toLowerCase().min(1).max(40);

export const conversationTagsSchema = z
  .array(conversationTagSchema)
  .max(20)
  .transform((tags) => Array.from(new Set(tags)));

export type ConversationTags = z.infer<typeof conversationTagsSchema>;

export const patchConversationSchema = z
  .object({
    status: conversationStatusSchema.optional(),
    expected_revision: z.number().int().positive().optional(),
    tags: conversationTagsSchema.optional(),
  })
  .refine((d) => d.status !== undefined || d.tags !== undefined, {
    message: "Provide status or tags.",
  });

export type PatchConversationInput = z.infer<typeof patchConversationSchema>;

export const bulkConversationActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("close"),
    ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal("archive"),
    ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal("mark-read"),
    ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal("pause-ai"),
    ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal("reactivate-bot"),
    ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal("transfer"),
    ids: z.array(z.string().uuid()).min(1),
    to_user_id: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  }),
]);

export type BulkConversationActionInput = z.infer<typeof bulkConversationActionSchema>;

export const openConversationWithContactSchema = z
  .object({
    channel_session_id: z.string().uuid().optional(),
    contact_id: z.string().uuid().optional(),
    phone_number: z.string().min(8).max(32).optional(),
    name: z.string().trim().min(1).max(200).optional(),
  })
  .refine((d) => !!d.contact_id || !!d.phone_number?.trim(), {
    message: "Informe contact_id ou phone_number.",
  });

export type OpenConversationWithContactInput = z.infer<typeof openConversationWithContactSchema>;

export const CONVERSATION_TERMINAL_STATUSES = ["closed", "archived"] as const;

export const CONVERSATION_QUEUE_STATUSES = ["open", "pending"] as const;

export const listConversationsQuerySchema = z.object({
  status: z
    .union([conversationStatusFiltroSchema, z.string()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const items = v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const validItems: Array<z.infer<typeof conversationStatusFiltroSchema>> = [];
      for (const item of items) {
        const r = conversationStatusFiltroSchema.safeParse(item);
        if (!r.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `invalid status: ${item}`,
          });
          return z.NEVER;
        }
        validItems.push(r.data);
      }
      return validItems.length > 0 ? validItems : undefined;
    }),
  comando: z
    .union([z.enum(COMANDOS_DO_BANCO), z.string()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const itemsLocal = v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (itemsLocal.length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "empty command" });
        return z.NEVER;
      }
      const validItemsLocal: ComandoDoBanco[] = [];
      for (const item of itemsLocal) {
        const r = z.enum(COMANDOS_DO_BANCO).safeParse(item);
        if (!r.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `invalid command: ${item}`,
          });
          return z.NEVER;
        }
        validItemsLocal.push(r.data);
      }
      return validItemsLocal;
    }),
  exclude_finished: z.boolean().optional(),
  closed_since: z.string().datetime().optional(),
  assigned_to: z.union([z.string().uuid(), z.literal("me"), z.literal("unassigned")]).optional(),
  channel_session_id: z.string().uuid().optional(),
  sector_id: z.string().uuid().optional(),
  tag: z
    .union([conversationTagSchema, z.array(conversationTagSchema).max(MAXIMO_DE_ETIQUETAS_NO_FILTRO)])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      const list = Array.isArray(v) ? v : [v];
      return list.length > 0 ? list : undefined;
    }),
  modo: z.enum(MODOS_DE_ETIQUETA).optional(),
  is_group: z.enum(["true", "false"]).optional(),
  unread: z.coerce.boolean().optional(),
  search: z
    .string()
    .trim()
    .refine(buscaValeConsulta, {
      message: `The search needs at least ${PISO_DA_BUSCA} characters.`,
    })
    .optional(),
  contact_id: z.string().uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListConversationsQuery = z.infer<typeof listConversationsQuerySchema>;

export const listMessagesQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;
