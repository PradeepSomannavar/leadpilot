



import { matchesHandoffKeyword, handoffKeywords } from "@/lib/agent-engine/agent/agent-config";
import { detectHumanHandoffRequest, isLeadInHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { messageBody, type MessageBodyRow } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { hasSessionCoverage, coverageLabels } from "@/lib/ai/agents/who-serves-to-session";
import type { JevConfig } from "@/lib/ai/decision/config";
import {
  observeRequests,
  type CurrentConversation,
  type ObservedRequests,
  type RuleMatch,
} from "@/lib/ai/decision/requests";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { isLikelyOptOut, isOptOutRequest } from "@/lib/opt-out/detection";
import { OPEN_LOAD_STATUSES } from "@/lib/routing/eligibility";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;
type Db = Parameters<typeof hasSessionCoverage>[0];





export function applyCurrentRule(messages: readonly string[], words: readonly string[]): RuleMatch {
  const unsubscribe = messages.some((m) => isOptOutRequest(m) || isLikelyOptOut(m));
  return {
    humano:
      unsubscribe || messages.some((m) => detectHumanHandoffRequest(m) || matchesHandoffKeyword(m, words)),
    opt_out: unsubscribe,
  };
}





export async function loadUnansweredCustomerMessages(
  db: Db,
  organizationId: string,
  conversationId: string,
): Promise<string[]> {
  const { rows } = await db.query<MessageBodyRow>(
    `select m.type, m.body, m.media_url, m.media_storage_path, m.media_derived_text
       from messages m
       join conversations c on c.organization_id = m.organization_id and c.id = m.conversation_id
      where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'inbound'
        and m.service_revision = c.service_revision
        and m.request_id is not distinct from c.current_request_id
        and not exists (
          select 1 from messages o
           where o.organization_id = $1 and o.conversation_id = $2 and o.direction = 'outbound'
             and o.sent_at >= c.service_started_at
             and (o.sent_at, o.id) > (m.sent_at, m.id)
        )
      order by m.sent_at desc, m.id desc
      limit 50`,
    [organizationId, conversationId],
  );
  return rows
    .reverse()

    .map((m) => messageBody(m))
    .filter((body) => body.trim() !== "");
}

export interface CustomerMessage {
  organizationId: string;
  messageId: string;
  conversationId: string | null;

  sessaoId: string | null;
  contactId: string | null;
  grupo: boolean;

  iaPodeResponder: boolean;

  atendimentoExterno: boolean;

  agentId: string | null;
  config: JevConfig;
  mensagem: string;
  idioma: Idioma;
}





export async function extractCustomerRequests(
  admin: Admin,
  c: CustomerMessage,
): Promise<ObservedRequests | null> {
  try {
    if (
      c.conversationId === null ||
      c.contactId === null ||
      c.grupo ||
      !c.iaPodeResponder ||
      c.atendimentoExterno
    ) {
      return null;
    }
    const conversationId = c.conversationId;
    const contactId = c.contactId;
    const pool = getRequestPool();
    const [contact, withOnePerson, agoWho, words, withoutAnswer] = await Promise.all([
      admin
        .from("contacts")
        .select("is_blocked")
        .eq("organization_id", c.organizationId)
        .eq("id", contactId)
        .maybeSingle(),
      isLeadInHandoff(pool, c.organizationId, contactId, { conversationId }),
      c.sessaoId === null ? null : hasSessionCoverage(pool, c.organizationId, c.sessaoId, { ignorarPausados: true }),
      coverageLabels(pool, c.organizationId, c.sessaoId, conversationId).then(handoffKeywords),
      loadUnansweredCustomerMessages(pool, c.organizationId, conversationId),
    ]);
    return await observeRequests(admin, {
      organizationId: c.organizationId,
      conversationId,
      messageId: c.messageId,
      contactId,
      agentId: c.agentId,
      mensagem: c.mensagem,
      idioma: c.idioma,
      config: c.config,

      regraPegou: applyCurrentRule([...withoutAnswer, c.mensagem], words),
      turno: {
        atendimentoExterno: c.atendimentoExterno,
        sessaoTemQuemAtenda: agoWho === true,
        iaPodeResponder: c.iaPodeResponder,
        contatoBloqueado: contact.error !== null || contact.data?.is_blocked !== false,
        contatoComUmaPessoa: withOnePerson,
        grupo: c.grupo,
      },
    });
  } catch (errorLocal) {
    logger.warn("[ai-sentiment-worker] os pedidos do cliente não foram perguntados ao Jev", {
      organization_id: c.organizationId,
      erro: errorLocal instanceof Error ? errorLocal.name : typeof errorLocal,
    });
    return null;
  }
}


export async function loadCurrentConversation(
  admin: Admin,
  organizationId: string,
  conversationId: string,

  receivedIn: string | null,
): Promise<CurrentConversation | null> {
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("assigned_to_user_id, status, bot_silenced_until, last_handoff_at")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (error !== null || data === null) return null;
    const c = data as {
      assigned_to_user_id: string | null;
      status: string;
      bot_silenced_until: string | null;
      last_handoff_at: string | null;
    };
    const open: readonly string[] = OPEN_LOAD_STATUSES;
    const silentUntil =
      c.bot_silenced_until === null
        ? null
        : c.bot_silenced_until === "infinity"
          ? Number.POSITIVE_INFINITY
          : Date.parse(c.bot_silenced_until);
    const pastIn = c.last_handoff_at === null ? null : Date.parse(c.last_handoff_at);
    return {
      encerrada: !open.includes(c.status),
      comUmaPessoa:
        c.assigned_to_user_id !== null ||
        (silentUntil !== null && silentUntil > Date.now()) ||
        (pastIn !== null && receivedIn !== null && pastIn >= Date.parse(receivedIn)),
    };
  } catch {
    return null;
  }
}
