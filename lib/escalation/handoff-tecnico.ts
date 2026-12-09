

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import { DERIVATION_FINISHED } from "@/lib/messaging/media/derivable";
import { returnCustomerServiceToAgent } from "@/lib/escalation/retomada";


export const TECHNICAL_HANDOFF_KEY = "handoff_tecnico";


const SILENCE_FORMAL = "infinity";


const STATUS_THAT_RETURN_TO_AUTOMATIC: ReadonlySet<string> = new Set([
  "open",
  "pending",
  "claimed",
  "ai_handling",
]);

export interface TechnicalHandoffMarker {
  causa: "derivacao_ausente";
  message_id: string;

  motivo_gravado: string;
  marcado_em: string;
  resolvido_em?: string;
}


export interface MessageWithReferral {
  media_url: string | null;
  media_derived_status: string | null;
}


export function isReferralStillOpen(messageLocal: MessageWithReferral | null | undefined): boolean {
  if (!messageLocal) return false;
  if (!messageLocal.media_url) return false;
  return !DERIVATION_FINISHED.has(messageLocal.media_derived_status ?? "");
}


export async function pendingTriggerReferral(
  db: { query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> },
  tenantId: string,
  messageId: string | null | undefined,
): Promise<{ messageId: string } | null> {
  if (!messageId) return null;
  try {
    const { rows } = await db.query(
      `select media_url, media_derived_status
         from messages
        where id = $1 and organization_id = $2 and direction = 'inbound'`,
      [messageId, tenantId],
    );
    const messageLocal2 = rows[0] as MessageWithReferral | undefined;
    if (!messageLocal2 || !isReferralStillOpen(messageLocal2)) return null;
    return { messageId };
  } catch {
    return null;
  }
}


const ONLY_MARKER_OF_MEDIA = /^\[[a-z_]+\]$/;


export function turnWithoutCustomerInput(pending: readonly string[] | undefined): boolean {
  if (!pending || pending.length === 0) return false;
  return pending.every((text) => ONLY_MARKER_OF_MEDIA.test(text.trim()));
}


export function readTechnicalHandoffMarker(metadata: unknown): TechnicalHandoffMarker | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const mark = (metadata as Record<string, unknown>)[TECHNICAL_HANDOFF_KEY];
  if (!mark || typeof mark !== "object" || Array.isArray(mark)) return null;
  const fields = mark as Record<string, unknown>;
  if (typeof fields.message_id !== "string" || typeof fields.motivo_gravado !== "string") return null;
  if (typeof fields.marcado_em !== "string") return null;
  if (typeof fields.resolvido_em === "string") return null;
  return {
    causa: "derivacao_ausente",
    message_id: fields.message_id,
    motivo_gravado: fields.motivo_gravado,
    marcado_em: fields.marcado_em,
  };
}

export interface ConversationInHandoff {
  status: string | null;
  bot_silenced_until: string | null;
  last_handoff_reason: string | null;
  assigned_to_user_id: string | null;
  assignee_kind: string | null;
  metadata: unknown;
}

export type PostReferralReaction =
  | { acao: "nada"; porque: string }
  /** Devolve pela MESMA função do botão e reenfileira o turno — #2210 ponto 2. */
  | { acao: "devolver" }
  /** Humano já assumiu ou já respondeu (ou a devolução não saiu): o motivo tem de parar de mentir. */
  | {
      acao: "corrigir_motivo";
      motivo: string;
      porque: "humano_assumiu" | "humano_respondeu" | "devolucao_falhou";
    };


export function motivoResolvido(quando: Date): string {
  return (
    `the missing audio transcription arrived at ${quando.toISOString()} — the handoff reason (no text transcription available) no longer applies`
  );
}


export function decidePostReferralReaction(input: {
  conversa: ConversationInHandoff;
  messageId: string;
  agora: Date;

  humanoRespondeuDepoisDaMarca?: boolean;
}): PostReferralReaction {
  const { conversa: conversationLocal, messageId, agora: now } = input;
  const markLocal = readTechnicalHandoffMarker(conversationLocal.metadata);
  if (!markLocal) return { acao: "nada", porque: "sem_marca" };
  if (markLocal.message_id !== messageId) return { acao: "nada", porque: "outra_mensagem" };
  if (conversationLocal.last_handoff_reason !== markLocal.motivo_gravado)
    return { acao: "nada", porque: "motivo_gravado_divergiu" };
  if (conversationLocal.bot_silenced_until !== SILENCE_FORMAL)
    return { acao: "nada", porque: "sem_handoff_formal" };
  if (conversationLocal.status && !STATUS_THAT_RETURN_TO_AUTOMATIC.has(conversationLocal.status))
    return { acao: "nada", porque: "conversa_encerrada" };


  if (conversationLocal.assigned_to_user_id || conversationLocal.assignee_kind === "user")
    return { acao: "corrigir_motivo", motivo: motivoResolvido(now), porque: "humano_assumiu" };



  if (input.humanoRespondeuDepoisDaMarca)
    return { acao: "corrigir_motivo", motivo: motivoResolvido(now), porque: "humano_respondeu" };

  return { acao: "devolver" };
}

type ReadConversation = ConversationInHandoff & {
  id: string;
  organization_id: string | null;
  contact_id: string | null;
  channel_session_id: string | null;
};

const ACTOR = { type: "webhook_source", id: "worker:media-derive" } as const;


export async function reactToReferralCompletion(
  admin: SupabaseClient,
  inputLocal: {
    organizationId: string;
    conversationId: string;
    messageId: string;
    requestId: string;
    agora?: Date;
  },
): Promise<PostReferralReaction> {
  const { organizationId, conversationId, messageId, requestId } = inputLocal;
  const nowLocal = inputLocal.agora ?? new Date();
  try {
    const { data, error } = await admin
      .from("conversations")
      .select(
        "id, organization_id, contact_id, channel_session_id, status, bot_silenced_until, last_handoff_reason, assigned_to_user_id, assignee_kind, metadata",
      )
      .eq("id", conversationId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) {
      logger.warn("handoff-tecnico: nao consegui ler a conversa", { error: error.message });
      return { acao: "nada", porque: "erro_de_leitura" };
    }
    const conversationLocal2 = data as ReadConversation | null;
    if (!conversationLocal2) return { acao: "nada", porque: "conversa_inexistente" };

    const markLocal2 = readTechnicalHandoffMarker(conversationLocal2.metadata);
    const humanRepliedAfterFromMark =
      markLocal2 !== null && (await humanRepliedAfterOf(admin, organizationId, conversationId, markLocal2.marcado_em));
    const decision = decidePostReferralReaction({ conversa: conversationLocal2, messageId, agora: nowLocal, humanoRespondeuDepoisDaMarca: humanRepliedAfterFromMark });
    if (decision.acao === "nada") return decision;

    if (decision.acao === "devolver") {
      let returned = false;
      try {
        const r = await returnCustomerServiceToAgent(
          { supabase: admin, organizationId, actor: ACTOR, requestId },
          { conversationId },
        );
        returned = r.ok;
      } catch (errorLocal) {
        logger.warn("handoff-tecnico: devolucao lancou", {
          conversationId,
          erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
        });
      }
      if (returned) {
        await recordResolution(admin, conversationLocal2, markLocal2, nowLocal, true);
        await reenqueueTurn(admin, { organizationId, conversation: conversationLocal2, messageId, requestId });
        return { acao: "devolver" };
      }
      // A devolução não saiu (conflito de atribuição, senha/booking, trava): o
      // handoff fica, mas o motivo não pode continuar mentindo.
      const reason = motivoResolvido(nowLocal);
      await correctReason(admin, conversationId, organizationId, reason);
      await recordResolution(admin, conversationLocal2, markLocal2, nowLocal, false);
      return { acao: "corrigir_motivo", motivo: reason, porque: "devolucao_falhou" };
    }

    await correctReason(admin, conversationId, organizationId, decision.motivo);
    await recordResolution(admin, conversationLocal2, markLocal2, nowLocal, false);
    return decision;
  } catch (errorLocal2) {
    logger.warn("handoff-tecnico: reacao nao aconteceu", {
      conversationId,
      messageId,
      erro: errorLocal2 instanceof Error ? errorLocal2.message : String(errorLocal2),
    });
    return { acao: "nada", porque: "erro" };
  }
}


async function humanRepliedAfterOf(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
  markedIn: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "outbound")
    .in("sent_via", ["user", "external_device"])
    .gt("created_at", markedIn)
    .limit(1);
  if (error) {
    logger.warn("handoff-tecnico: nao consegui saber se um humano respondeu", { error: error.message });
    return true;
  }
  return (data ?? []).length > 0;
}

async function correctReason(
  admin: SupabaseClient,
  conversationId: string,
  organizationId: string,
  reasonLocal: string,
): Promise<void> {
  const { error } = await admin
    .from("conversations")
    .update({ last_handoff_reason: reasonLocal })
    .eq("id", conversationId)
    .eq("organization_id", organizationId);
  if (error) logger.warn("handoff-tecnico: motivo nao corrigido", { error: error.message });
}


async function recordResolution(
  admin: SupabaseClient,
  conversationLocal3: ReadConversation,
  markLocal3: TechnicalHandoffMarker | null,
  quando: Date,
  returnedLocal: boolean,
): Promise<void> {
  if (!markLocal3) return;
  const metadata = {
    ...((conversationLocal3.metadata && typeof conversationLocal3.metadata === "object"
      ? conversationLocal3.metadata
      : {}) as Record<string, unknown>),
    [TECHNICAL_HANDOFF_KEY]: {
      ...markLocal3,
      resolvido_em: quando.toISOString(),
      ...(returnedLocal ? { devolvido: true } : {}),
    },
  };
  const { error } = await admin
    .from("conversations")
    .update({ metadata })
    .eq("id", conversationLocal3.id)
    .eq("organization_id", conversationLocal3.organization_id ?? "");
  if (error) logger.warn("handoff-tecnico: marca nao resolvida", { error: error.message });
}


async function reenqueueTurn(
  admin: SupabaseClient,
  inputLocal2: {
    organizationId: string;
    conversation: ReadConversation;
    messageId: string;
    requestId: string;
  },
): Promise<void> {
  const { organizationId, conversation, messageId, requestId } = inputLocal2;
  const { error } = await admin.rpc("emit_event", {
    p_event_type: "ai_agent.dispatch_requested",
    p_entity_kind: "message",
    p_entity_id: messageId,
    p_payload: {
      organization_id: organizationId,
      conversation_id: conversation.id,
      contact_id: conversation.contact_id,
      channel_session_id: conversation.channel_session_id,
      inbound_message_id: messageId,
    },
    p_metadata: { source: "media-derive-worker", request_id: requestId, motivo: "derivacao_concluiu_apos_handoff" },
    p_organization_id: organizationId,
  });
  if (error) logger.warn("handoff-tecnico: turno nao reenfileirado", { error: error.message });
}
