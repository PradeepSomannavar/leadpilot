/** Schemas Zod do EPIC-03 Inbox + Messaging. */
import { z } from "zod";
import { COMANDOS_DO_BANCO, type ComandoDoBanco } from "@/lib/inbox/comando-da-conversa";
import {
  MAXIMO_DE_ETIQUETAS_NO_FILTRO,
  MODOS_DE_ETIQUETA,
} from "@/lib/inbox/marcador-da-conversa";
import { PISO_DA_BUSCA, buscaValeConsulta } from "@/lib/inbox/termo-de-busca";
import { NOME_DE_ARQUIVO_MAX } from "@/lib/messaging/media/nome-de-arquivo";

/**
 * O que a API aceita ESCREVER. Cinco valores, e a ausência de `pending`/`resolved`
 * é deliberada:
 */
export const conversationStatusSchema = z.enum([
  "open",
  "claimed",
  "ai_handling",
  "closed",
  "archived",
]);

/** O que a API aceita FILTRAR. Sete — o vocabulário inteiro do CHECK do banco. */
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
  // Envio de template aprovado (canal oficial, fora da janela de 24h). Não é
  // "texto com outro nome":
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

/** Os CAMPOS do envio, uma vez só. */
const camposDoEnvio = z.object({
  conversation_id: z.string().uuid(),
  type: messageTypeSchema.default("text"),
  body: z.string().min(1).max(4096).optional(),
  media_url: z.string().url().optional(),
  media_storage_path: z.string().min(1).max(500).optional(),
  /** O nome ORIGINAL do anexo (#4457) — o que a pessoa escolheu no seletor. */
  media_filename: z.string().min(1).max(NOME_DE_ARQUIVO_MAX).optional(),
  media_mime: z.string().optional(),
  media_size_bytes: z.number().int().positive().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** Só em `type: "template"`. Nome exato aprovado na Meta. */
  template_name: z.string().min(1).max(512).optional(),
  /** Só em `type: "template"`. `pt_BR` e `pt` são templates DISTINTOS. */
  template_language: z.string().min(2).max(16).optional(),
  /**
   * Só em `type: "template"`. Valor por slot, chaveado por `slotKey`
   * (`lib/channels/meta/build-components.ts`) — a MESMA função que o formulário …
   */
  template_values: z.record(z.string(), z.string()).optional(),
  /** A mensagem que esta responde — o id da NOSSA linha, não o do provider. */
  reply_to_message_id: z.string().uuid().optional(),
  /** Quem DECIDIU este envio, quando quem aperta é um token (#1613). */
  on_behalf_of_user_id: z.string().uuid().optional(),
});

/** O que a mensagem leva — o mesmo para os dois identificadores. */
type ConteudoDoEnvio = {
  type: z.infer<typeof messageTypeSchema>;
  body?: string | undefined;
  media_url?: string | undefined;
  media_storage_path?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
};

/**
 * A mensagem precisa levar ALGUMA coisa: texto, mídia ou o cartão de contato
 * compartilhado.
 */
function conteudoObrigatorio(d: ConteudoDoEnvio): boolean {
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

export const sendMessageSchema = camposDoEnvio.refine(conteudoObrigatorio, {
  message:
    "body, media_url, media_storage_path, metadata.shared_contact_id or metadata.shared_contact.phone_number required",
  path: ["body"],
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

/** O corpo da rota de envio aceita UM DOS DOIS identificadores (#4513). */
export const sendMessagePorTelefoneSchema = camposDoEnvio
  .extend({
    conversation_id: z.string().uuid().optional(),
    /** O número como o conector o tem (E.164 com `+`, ou só dígitos). */
    phone_number: z.string().min(8).max(32).optional(),
  })
  .refine(conteudoObrigatorio, {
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

/** G3-01: transferência imediata (decisão G1-06d) — reatribui com motivo opcional. */
export const transferConversationSchema = z.object({
  to_user_id: z.string().uuid(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export type TransferConversationInput = z.infer<typeof transferConversationSchema>;

export const updateConversationStatusSchema = z.object({
  status: conversationStatusSchema,
});

export type UpdateConversationStatusInput = z.infer<typeof updateConversationStatusSchema>;

/**
 * G3-05: normalização reutilizável de tag (mesmo shape de contacts.tags /
 * crm_leads.tags — text[]). trim + lowercase; 1..40 chars por tag.
 */
export const conversationTagSchema = z.string().trim().toLowerCase().min(1).max(40);

/** ≤20 tags, deduplicadas após normalização. */
export const conversationTagsSchema = z
  .array(conversationTagSchema)
  .max(20)
  .transform((tags) => Array.from(new Set(tags)));

export type ConversationTags = z.infer<typeof conversationTagsSchema>;

/** G3-05: PATCH /conversations/[id] aceita status e/ou tags (ao menos um). */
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

/** POST /api/v1/conversations/bulk (#2484, fatia F1) — ações em lote na Inbox. */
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
    // Mesmo contrato do `transferConversationSchema` — o destino é membro
    // agent+ da org da sessão, validado pelo handler da conversa.
    to_user_id: z.string().uuid(),
    reason: z.string().trim().min(1).max(500).optional(),
  }),
]);

export type BulkConversationActionInput = z.infer<typeof bulkConversationActionSchema>;

/** POST /conversations/open-with-contact — abrir inbox a partir de cartão de contato. */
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

/** Estados TERMINAIS: atendimento encerrado; nova entrada válida pode reabrir. */
export const CONVERSATION_TERMINAL_STATUSES = ["closed", "archived"] as const;

/** OS STATUS EM QUE UMA CONVERSA SEM DONO ESTÁ ESPERANDO UMA PESSOA. */
export const CONVERSATION_QUEUE_STATUSES = ["open", "pending"] as const;

export const listConversationsQuerySchema = z.object({
  /** Um status, ou vários separados por vírgula (`?status=open,pending`). */
  status: z
    .union([conversationStatusFiltroSchema, z.string()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const itens = v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const validos: Array<z.infer<typeof conversationStatusFiltroSchema>> = [];
      for (const item of itens) {
        const r = conversationStatusFiltroSchema.safeParse(item);
        if (!r.success) {
          // Recusa em vez de ignorar: filtro com valor desconhecido devolveria
          // uma lista MENOR sem nada dizendo por quê — e uma lista curta parece …
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `invalid status: ${item}`,
          });
          return z.NEVER;
        }
        validos.push(r.data);
      }
      return validos.length > 0 ? validos : undefined;
    }),
  /** QUEM MANDA na conversa — um valor, ou vários separados por vírgula. */
  comando: z
    .union([z.enum(COMANDOS_DO_BANCO), z.string()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      const itens = v
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (itens.length === 0) {
        // AQUI ELE DIVERGE DO `status`, DE PROPÓSITO. Lá, lista vazia vira
        // `undefined` — "sem filtro". Aqui isso seria a pior saída
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "empty command" });
        return z.NEVER;
      }
      const validos: ComandoDoBanco[] = [];
      for (const item of itens) {
        const r = z.enum(COMANDOS_DO_BANCO).safeParse(item);
        if (!r.success) {
          // Mesma razão do `status`: recusar, não ignorar. Uma lista menor sem
          // explicação parece resposta.
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `invalid command: ${item}`,
          });
          return z.NEVER;
        }
        validos.push(r.data);
      }
      return validos;
    }),
  /** Esconde as conversas terminais (fechada/arquivada). */
  exclude_finished: z.boolean().optional(),
  /**
   * Só as conversas encerradas a partir deste instante (`service_closed_at`).
   * A ordem da lista é por última mensagem:
   */
  closed_since: z.string().datetime().optional(),
  assigned_to: z.union([z.string().uuid(), z.literal("me"), z.literal("unassigned")]).optional(),
  channel_session_id: z.string().uuid().optional(),
  /** A FILA (#3876, fatia F3): só as conversas classificadas neste setor. */
  sector_id: z.string().uuid().optional(),
  /** O MARCADOR, e agora VÁRIOS (#1274). */
  tag: z
    .union([conversationTagSchema, z.array(conversationTagSchema).max(MAXIMO_DE_ETIQUETAS_NO_FILTRO)])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      const lista = Array.isArray(v) ? v : [v];
      // Lista VAZIA vira `undefined`, e não `[]`. O `getAll` devolve `[]` numa
      // URL sem o parâmetro, e `[]` dentro de um `cs` é um filtro que NÃO CASA …
      return lista.length > 0 ? lista : undefined;
    }),
  /**
   * E ou OU entre as etiquetas escolhidas (#1274). `e` é o padrão, e é o que
   * uma etiqueta só já significava — logo, o parâmetro só importa havendo duas.
   */
  modo: z.enum(MODOS_DE_ETIQUETA).optional(),
  /**
   * A aba "Grupos" do inbox (Task 10). `"true"`/`"false"` como STRING — vem de
   * `searchParams`, que só conhece texto — e não `z.coerce.boolean()`, que …
   */
  is_group: z.enum(["true", "false"]).optional(),
  /** Só as que têm mensagem não lida para o dono. */
  unread: z.coerce.boolean().optional(),
  /**
   * O termo de busca. A régua inteira vive em `lib/inbox/termo-de-busca.ts`, e a
   * tela lê a MESMA — repetir aqui faria os dois divergirem, e a divergência …
   */
  search: z
    .string()
    .trim()
    .refine(buscaValeConsulta, {
      message: `The search needs at least ${PISO_DA_BUSCA} characters.`,
    })
    .optional(),
  /** Só as conversas DESTE contato — e o filtro é do BANCO, não da página (#2184). */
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
