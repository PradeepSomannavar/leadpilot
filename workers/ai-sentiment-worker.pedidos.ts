



import { matchesHandoffKeyword, palavrasDePassagem } from "@/lib/agent-engine/agent/agent-config";
import { detectHumanHandoffRequest, isLeadInHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { corpoDaMensagem, type CorpoDaMensagemRow } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { haQuemAtendaASessao, palavrasDeQuemPodeAtender } from "@/lib/ai/agents/quem-atende-a-sessao";
import type { ConfigDoJev } from "@/lib/ai/decisao/config";
import {
  observarPedidos,
  type AConversaAgora,
  type PedidosObservados,
  type RegraPegou,
} from "@/lib/ai/decisao/pedidos";
import type { Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { ehOptOutProvavel, ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import { OPEN_LOAD_STATUSES } from "@/lib/routing/eligibility";
import type { createAdminClient } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof createAdminClient>;
type Db = Parameters<typeof haQuemAtendaASessao>[0];





export function regraDeHoje(messages: readonly string[], words: readonly string[]): RegraPegou {
  const unsubscribe = messages.some((m) => ehPedidoDeOptOut(m) || ehOptOutProvavel(m));
  return {
    humano:
      unsubscribe || messages.some((m) => detectHumanHandoffRequest(m) || matchesHandoffKeyword(m, words)),
    opt_out: unsubscribe,
  };
}





export async function mensagensDoClienteSemResposta(
  db: Db,
  organizationId: string,
  conversationId: string,
): Promise<string[]> {
  const { rows } = await db.query<CorpoDaMensagemRow>(
    `select m.type, m.body, m.media_url, m.media_storage_path, m.media_derived_text
       from messages m
       join conversations c on c.organization_id = m.organization_id and c.id = m.conversation_id
      where m.organization_id = $1 and m.conversation_id = $2 and m.direction = 'inbound'
        and m.service_revision = c.service_revision
        and m.demanda_id is not distinct from c.current_demanda_id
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

    .map((m) => corpoDaMensagem(m))
    .filter((body) => body.trim() !== "");
}

export interface MensagemDoCliente {
  organizationId: string;
  messageId: string;
  conversationId: string | null;

  sessaoId: string | null;
  contactId: string | null;
  grupo: boolean;

  iaPodeResponder: boolean;

  atendimentoExterno: boolean;

  agentId: string | null;
  config: ConfigDoJev;
  mensagem: string;
  idioma: Idioma;
}





export async function perguntarOsPedidosDoCliente(
  admin: Admin,
  c: MensagemDoCliente,
): Promise<PedidosObservados | null> {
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
      c.sessaoId === null ? null : haQuemAtendaASessao(pool, c.organizationId, c.sessaoId, { ignorarPausados: true }),
      palavrasDeQuemPodeAtender(pool, c.organizationId, c.sessaoId, conversationId).then(palavrasDePassagem),
      mensagensDoClienteSemResposta(pool, c.organizationId, conversationId),
    ]);
    return await observarPedidos(admin, {
      organizationId: c.organizationId,
      conversationId,
      messageId: c.messageId,
      contactId,
      agentId: c.agentId,
      mensagem: c.mensagem,
      idioma: c.idioma,
      config: c.config,

      regraPegou: regraDeHoje([...withoutAnswer, c.mensagem], words),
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


export async function aConversaAgora(
  admin: Admin,
  organizationId: string,
  conversationId: string,

  receivedIn: string | null,
): Promise<AConversaAgora | null> {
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
