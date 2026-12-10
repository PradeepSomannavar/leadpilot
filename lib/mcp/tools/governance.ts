/** MCP tools de governança de atendimento (G6-01, spec 13 §6). */
import { z } from "zod";

import { observeServiceOrigin } from "@/lib/customer-service/source";
import {
  setConversationDepartment,
  type DepartmentRejection,
} from "@/lib/customer-service/sector-of-the-conversation";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { normalizeTags } from "@/lib/contacts/tag-normalizada";
import { conversationTagSchema, conversationTagsSchema } from "@/lib/schemas/messaging";
import { getQueueStatus } from "@/lib/routing/queue";
import { assistedModeMarker } from "@/lib/automation/assisted-stop";
import type { McpContext } from "../types";
import type { McpToolDefinition } from "../types";

/** Payload de auditoria a partir do ator do ctx (user humano ou ai_agent). */
function actorAudit(ctx: McpContext): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  const actor = ctx.actor;
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: { actor_type: actor.type, actor_id: actor.id, ...assistedModeMarker(actor) },
  };
}

// crm_assign_conversation

const assignInputShape = {
  conversation_id: z.string().uuid(),
  /** null = release (volta à fila). */
  to_user_id: z.string().uuid().nullable().default(null),
  reason: z.enum(["transfer", "release"]).default("transfer"),
};

/** Cross-field: release ⇔ to_user_id null; transfer ⇔ to_user_id preenchido. */
const assignObject = z
  .object(assignInputShape)
  .refine((d) => (d.to_user_id === null) === (d.reason === "release"), {
    message: "release exige to_user_id null; transfer exige to_user_id.",
  });

export const crmAssignConversation: McpToolDefinition<typeof assignInputShape> = {
  name: "crm_assign_conversation",
  description:
    "Assigns/transfers a conversation to an agent (reason='transfer', to_user_id filled in) or releases it back to the queue (reason='release', to_user_id null). Saves an audited assignment event. Refuses a destination from another org (membership guard). Idempotent: if the conversation is already in the target state, it returns success without duplicating the event. Assigning doesn't interrupt your own turn: it can be called together with the handoff to a person, in any order.",
  inputSchema: assignInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const parsed = assignObject.parse(input);

    // Defesa em profundidade — service role bypassa RLS: a conversa TEM que ser da org.
    const { data: conv, error: convErr } = await ctx.supabase
      .from("conversations")
      .select("id, organization_id, assigned_to_user_id")
      .eq("id", parsed.conversation_id)
      .eq("organization_id", ctx.organizationId)
      .maybeSingle();
    if (convErr) throw new Error(convErr.message);
    if (!conv) throw new Error("conversation_not_found");

    const currentOwner = conv.assigned_to_user_id ?? null;

    // Idempotência por (conversation_id, to, reason) — REPLAY (comando repetido
    // após o 1º já ter aplicado):
    if (currentOwner === parsed.to_user_id) {
      return {
        assigned: true,
        conversation_id: parsed.conversation_id,
        assigned_to_user_id: parsed.to_user_id,
        reason: parsed.reason,
        idempotent: true,
      };
    }

    // fn_conversation_assign: UPDATE + assignment event na MESMA transação; RAISE
    // (guard INB-06a) se destino não é membro ativo da org.
    const { data: rows, error: assignErr } = await ctx.supabase.rpc("fn_conversation_assign", {
      p_organization_id: ctx.organizationId,
      p_conversation_id: parsed.conversation_id,
      p_to_user_id: parsed.to_user_id,
      p_reason: parsed.reason,
      p_expected_assignee: currentOwner,
      p_enforce_expected: true,
      p_source_job_id: ctx.sourceJobId ?? null,
    });
    if (assignErr) throw new Error(assignErr.message);
    if (!Array.isArray(rows) || rows.length === 0) {
      // 0 rows = perdeu o optimistic lock. Re-lê: se o dono já é o alvo, foi a
      // corrida idêntica (sibling aplicou) ⇒ idempotente.
      const { data: recheck } = await ctx.supabase
        .from("conversations")
        .select("assigned_to_user_id")
        .eq("id", parsed.conversation_id)
        .eq("organization_id", ctx.organizationId)
        .maybeSingle();
      if (recheck && (recheck.assigned_to_user_id ?? null) === parsed.to_user_id) {
        return {
          assigned: true,
          conversation_id: parsed.conversation_id,
          assigned_to_user_id: parsed.to_user_id,
          reason: parsed.reason,
          idempotent: true,
        };
      }
      throw new Error("assignment_conflict");
    }

    const a = actorAudit(ctx);
    await audit({
      action: parsed.reason === "release" ? "conversation.released" : "conversation.transferred",
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: "conversation",
      resourceId: parsed.conversation_id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, to_user_id: parsed.to_user_id, reason: parsed.reason, via: "mcp" },
    });

    return {
      assigned: true,
      conversation_id: parsed.conversation_id,
      assigned_to_user_id: parsed.to_user_id,
      reason: parsed.reason,
      idempotent: false,
    };
  },
};

// crm_manage_tags

const TAG_TARGET_TABLE = {
  conversation: "conversations",
  contact: "contacts",
  lead: "crm_leads",
} as const;

const TAG_AUDIT_ACTION = {
  conversation: "conversation.tags_changed",
  contact: "contact.tags_changed",
  lead: "lead.tags_changed",
} as const;

/**
 * O evento "ganhou tag" de cada alvo — o MESMO que a tela emite (PATCH de
 * contato em `app/api/v1/contacts/_handler.ts`, PATCH de negócio em …
 */
const TAG_ADDED_EVENT = {
  contact: { eventType: "contact.tag_added", entityKind: "contact" },
  lead: { eventType: "lead.tag_added", entityKind: "crm_lead" },
} as const;

const tagsInputShape = {
  target_kind: z.enum(["conversation", "contact", "lead"]),
  target_id: z.string().uuid(),
  add: z.array(z.string()).optional(),
  remove: z.array(z.string()).optional(),
};

export const crmManageTags: McpToolDefinition<typeof tagsInputShape> = {
  name: "crm_manage_tags",
  description:
    "Adds/removes tags on a conversation, contact or lead. Tags are normalized (lowercase, trim, ≤40 chars each, ≤20 in total). Provide at least one of add/remove. Refuses a target from another org.",
  inputSchema: tagsInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const addTags = (input.add ?? []).map((t) => conversationTagSchema.parse(t));
    const removeTags = new Set((input.remove ?? []).map((t) => conversationTagSchema.parse(t)));
    if (addTags.length === 0 && removeTags.size === 0) {
      throw new Error("provide at least one tag in add or remove");
    }

    const table = TAG_TARGET_TABLE[input.target_kind];

    // O contato do negócio entra na origem do atendimento do evento "ganhou tag".
    const columns: string = input.target_kind === "lead" ? "id, tags, contact_id" : "id, tags";
    const { data, error: fetchErr } = await ctx.supabase
      .from(table)
      .select(columns)
      .eq("id", input.target_id)
      .eq("organization_id", ctx.organizationId)
      .maybeSingle();
    if (fetchErr) throw new Error(fetchErr.message);
    if (!data) throw new Error("target_not_found");
    const row = data as unknown as { tags: string[] | null; contact_id?: string | null };

    // O que já está gravado pode vir em caixa mista (dado anterior à #1224):
    // sem normalizar aqui, `remove:
    const current = normalizeTags(row.tags ?? []);
    const merged = [...current, ...addTags].filter((t) => !removeTags.has(t));
    // Dedup + teto de 20 (rejeita se estourar) — mesma validação da G3-05.
    const nextTags = conversationTagsSchema.parse(merged);

    // Só as tags que o alvo NÃO tinha: pôr de novo a que já estava não é "ganhar".
    const addedTags = nextTags.filter((t) => !current.includes(t));
    const eventOfTag = input.target_kind === "conversation" ? null : TAG_ADDED_EVENT[input.target_kind];
    const contactOfTarget =
      input.target_kind === "contact"
        ? input.target_id
        : (row.contact_id ?? null);
    // Observada ANTES da escrita, como a tela faz: é o atendimento em que a tag entrou.
    const tagServiceOrigin =
      eventOfTag && addedTags.length > 0
        ? await observeServiceOrigin(ctx.supabase, ctx.organizationId, contactOfTarget)
        : null;

    const { error: updateErr } = await ctx.supabase
      .from(table)
      .update({ tags: nextTags })
      .eq("id", input.target_id)
      .eq("organization_id", ctx.organizationId);
    if (updateErr) throw new Error(updateErr.message);

    const a = actorAudit(ctx);
    await audit({
      action: TAG_AUDIT_ACTION[input.target_kind],
      actorUserId: a.actorUserId,
      actorApiTokenId: ctx.apiTokenId,
      organizationId: ctx.organizationId,
      resourceType: input.target_kind,
      resourceId: input.target_id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, tags: nextTags, via: "mcp" },
    });

    if (eventOfTag && addedTags.length > 0) {
      // Mesmo envelope da tela. A tag já está gravada: falha ao emitir vira log,
      // nunca desfaz a escrita nem derruba a ferramenta.
      const { error: emitErr } = await ctx.supabase.rpc("emit_event", {
        p_event_type: eventOfTag.eventType,
        p_entity_kind: eventOfTag.entityKind,
        p_entity_id: input.target_id,
        p_payload: { added_tags: addedTags, tags: nextTags, service_origin: tagServiceOrigin },
        p_metadata: { request_id: ctx.requestId, ...a.metadataActor, via: "mcp" },
        p_organization_id: ctx.organizationId,
      });
      if (emitErr) {
        logger.error("[crm_manage_tags] emit_event falhou", {
          organization_id: ctx.organizationId,
          event_type: eventOfTag.eventType,
          error: emitErr.message,
        });
      }
    }

    return { target_kind: input.target_kind, target_id: input.target_id, tags: nextTags };
  },
};

// crm_set_conversation_sector (#3881)

const setSectorInputShape = {
  conversation_id: z.string().uuid(),
  /**
   * A fila de destino. UUID obrigatório de propósito: `null` limparia a
   * classificação, e limpar é gesto de gente na tela (a rota humana).
   */
  sector_id: z.string().uuid().describe("id of a support department of this organization"),
  /**
   * Opt-in explícito para reclassificar a conversa que uma PESSOA já classificou.
   * Desligado por padrão:
   */
  sobrescrever_setor_manual: z.boolean().optional(),
};

/**
 * O motivo da recusa vira CÓDIGO na borda da ferramenta: o modelo lê o código e
 * o runtime o registra.
 */
const REFUSAL_OF_SECTOR_MCP: Record<DepartmentRejection, string> = {
  conversa_nao_encontrada: "conversation_not_found",
  setor_inexistente: "sector_not_found",
  conversa_encerrada: "conversation_closed",
  setor_manual_preservado: "sector_set_manually",
  limpeza_nao_permitida: "sector_required",
  setores_desligados: "sectors_module_off",
  falha_ao_gravar: "sector_write_failed",
};

export const crmSetConversationSector: McpToolDefinition<typeof setSectorInputShape> = {
  name: "crm_set_conversation_sector",
  description:
    "Puts the conversation into a support DEPARTMENT (queue) of this organization. Use it during triage, when you've already understood the subject: payment/invoice request → the finance department, international travel → the international department. Refuses a nonexistent department, a closed conversation and a department a person chose by hand (unless sobrescrever_setor_manual=true). If the conversation has no owner, it goes back to the department's distribution. Records an audit with the source and destination departments. It doesn't change who's responsible.",
  inputSchema: setSectorInputShape,
  category: "write",
  requiresRole: "agent",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const a = actorAudit(ctx);
    const result = await setConversationDepartment({
      // Service role: a IA não tem sessão. As três cercas viraram explícitas na
      // régua compartilhada (organização da fonte confiável, conversa conferida …
      db: ctx.supabase,
      organizationId: ctx.organizationId,
      conversationId: input.conversation_id,
      sectorId: input.sector_id,
      origem: "ia",
      sobrescreverSetorManual: input.sobrescrever_setor_manual === true,
      ator: {
        tipo: ctx.actor.type === "ai_agent" ? "ai_agent" : "api_token",
        userId: a.actorUserId,
        apiTokenId: ctx.apiTokenId,
        id: ctx.actor.id,
      },
      requestId: ctx.requestId,
    });
    if (!result.ok) throw new Error(REFUSAL_OF_SECTOR_MCP[result.motivo]);

    return {
      conversation_id: input.conversation_id,
      sector_id: result.para,
      previous_sector_id: result.de,
      changed: result.mudou,
      requeued: result.redistribuiu,
    };
  },
};

// crm_get_queue_status

const queueInputShape = {};

export const crmGetQueueStatus: McpToolDefinition<typeof queueInputShape> = {
  name: "crm_get_queue_status",
  description:
    "Snapshot of the org's support queue: queue_size (open conversations without an owner), avg_wait_seconds (average wait since the customer's last message) and online_eligible_count (agents who can pull from the queue now). Read-only.",
  inputSchema: queueInputShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (_input, ctx) => {
    return getQueueStatus(ctx.supabase, ctx.organizationId, new Date());
  },
};
