/**
 * OS PEDIDOS DO CLIENTE, DO LADO DO WORKER DE CLIMA — a cola entre o Jev
 * (`lib/ai/decisao/pedidos.ts`) e o que só o worker lê:
 */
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

/**
 * O que a regra de hoje já pegou nas mensagens do cliente ainda sem resposta
 * (esta inclusa), com as palavras de passagem de quem pode atender:
 */
export function regraDeHoje(mensagens: readonly string[], palavras: readonly string[]): RegraPegou {
  const descadastro = mensagens.some((m) => ehPedidoDeOptOut(m) || ehOptOutProvavel(m));
  return {
    humano:
      descadastro || mensagens.some((m) => detectHumanHandoffRequest(m) || matchesHandoffKeyword(m, palavras)),
    opt_out: descadastro,
  };
}

/**
 * O que o cliente escreveu desde a última resposta do nosso lado — o conjunto
 * que o turno lê (`inboundsNaoRespondidos` sobre o histórico de …
 */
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
    // Seta, não `.map(corpoDaMensagem)`: o índice do map cairia no 2º parâmetro (`verImagens`).
    .map((m) => corpoDaMensagem(m))
    .filter((corpo) => corpo.trim() !== "");
}

export interface MensagemDoCliente {
  organizationId: string;
  messageId: string;
  conversationId: string | null;
  /** O número da conversa (`conversations.channel_session_id`). */
  sessaoId: string | null;
  contactId: string | null;
  grupo: boolean;
  /** A elegibilidade DESTA conversa (`permite`), que o worker já leu. */
  iaPodeResponder: boolean;
  /** A organização delegou o atendimento a um sistema de fora (`ai_dispatch_mode = 'external'`). */
  atendimentoExterno: boolean;
  /** O agente que o worker resolveu, para a linha de custo — não decide se o turno roda. */
  agentId: string | null;
  config: ConfigDoJev;
  mensagem: string;
  idioma: Idioma;
}

/**
 * Lê a regra e os fatos, e pergunta (`observarPedidos`). `null` quando nada
 * foi lido — fora do turno pelos fatos que o worker já tem, ou uma leitura que …
 */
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
    const [contato, comUmaPessoa, haQuem, palavras, semResposta] = await Promise.all([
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
      // Esta mensagem entra sempre: é dela que o Jev é perguntado.
      regraPegou: regraDeHoje([...semResposta, c.mensagem], palavras),
      turno: {
        atendimentoExterno: c.atendimentoExterno,
        sessaoTemQuemAtenda: haQuem === true,
        iaPodeResponder: c.iaPodeResponder,
        contatoBloqueado: contato.error !== null || contato.data?.is_blocked !== false,
        contatoComUmaPessoa: comUmaPessoa,
        grupo: c.grupo,
      },
    });
  } catch (erro) {
    logger.warn("[ai-sentiment-worker] os pedidos do cliente não foram perguntados ao Jev", {
      organization_id: c.organizationId,
      erro: erro instanceof Error ? erro.name : typeof erro,
    });
    return null;
  }
}

/** A conversa AGORA, lida logo antes de o aviso de "Avisar a equipe" abrir: */
export async function aConversaAgora(
  admin: Admin,
  organizationId: string,
  conversationId: string,
  /** Quando a mensagem entrou (`messages.created_at`, o relógio do banco, como `last_handoff_at`). */
  recebidaEm: string | null,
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
    const abertos: readonly string[] = OPEN_LOAD_STATUSES;
    const caladoAte =
      c.bot_silenced_until === null
        ? null
        : c.bot_silenced_until === "infinity"
          ? Number.POSITIVE_INFINITY
          : Date.parse(c.bot_silenced_until);
    const passadaEm = c.last_handoff_at === null ? null : Date.parse(c.last_handoff_at);
    return {
      encerrada: !abertos.includes(c.status),
      comUmaPessoa:
        c.assigned_to_user_id !== null ||
        (caladoAte !== null && caladoAte > Date.now()) ||
        (passadaEm !== null && recebidaEm !== null && passadaEm >= Date.parse(recebidaEm)),
    };
  } catch {
    return null;
  }
}
