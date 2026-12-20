
import type pg from 'pg';
import { z } from 'zod';

import { logger } from '@/lib/logger';

import { tool } from '../edge/llm/run-model-call';
import { loadPublishedAgentConfigById } from './agent-config';
import { conversationCampaignAgent } from './campaign-agent';
import { loadActiveRouter, type LoadedRouter, type RouterMember } from './router-config';


export const AGENT_TRANSFER_REASONS = [
  'pedido_do_agente',
  'pedido_do_operador',
  'regra_de_automacao',
] as const;
export type AgentTransferReason =
  (typeof AGENT_TRANSFER_REASONS)[number];

const TRANSFER_REASON_DB: Record<AgentTransferReason, string> = {
  pedido_do_agente: 'agent_request',
  pedido_do_operador: 'operator_request',
  regra_de_automacao: 'automation_rule',
};


export const TRANSFER_REJECTION_CODES = [

  'conversa_nao_encontrada',

  'sem_roteador',

  'roteador_sem_sticky',

  'roteador_por_remetente',

  'conversa_de_campanha',

  'agente_inexistente',

  'agente_pausado',

  'agente_fora_do_roteador',

  'ja_esta_no_agente',
] as const;
export type TransferRejectionCode =
  (typeof TRANSFER_REJECTION_CODES)[number];


export class AgentTransferRejected extends Error {
  constructor(
    readonly codigo: TransferRejectionCode,
    messageLocal: string,
  ) {
    super(messageLocal);
    this.name = 'TransferenciaDeAgenteRecusada';
  }
}

export interface TransferInput {
  organizationId: string;
  conversationId: string;
  agenteDestinoId: string;
  motivo: AgentTransferReason;

  solicitadoPor?: string | null;

  jobId?: string | null;
}

export interface TransferResult {

  agenteAnteriorId: string | null;
  agenteDestinoId: string;

  intentName: string;
  routerId: string;
}

interface ConversaRow {
  channel_session_id: string | null;
  active_ai_agent_id: string | null;
}


export function routerBySender(router: LoadedRouter): boolean {
  return router.senderRoutes !== undefined &&
    (!Array.isArray(router.senderRoutes) || router.senderRoutes.length > 0);
}


export async function handoffRouter(
  db: pg.Pool,
  organizationId: string,
  conversationId: string,
  channelSessionId: string | null,
): Promise<LoadedRouter> {
  const router =
    channelSessionId === null ? null : await loadActiveRouter(db, organizationId, channelSessionId);
  if (router === null) {
    throw new AgentTransferRejected(
      'sem_roteador',
      'This conversation\'s number has no active router — the number\'s agent is the one who replies.',
    );
  }
  if (routerBySender(router)) {
    throw new AgentTransferRejected(
      'roteador_por_remetente',
      'This number\'s router chooses the agent by the phone number of whoever writes.',
    );
  }
  const idFromCampaign = await conversationCampaignAgent(db, organizationId, conversationId);
  if (idFromCampaign !== null && (await loadPublishedAgentConfigById(db, organizationId, idFromCampaign)) !== null) {
    throw new AgentTransferRejected(
      'conversa_de_campanha',
      'The conversation came from a campaign with its own agent — that agent is the one who replies.',
    );
  }
  if (!router.sticky) {
    throw new AgentTransferRejected(
      'roteador_sem_sticky',
      'This number\'s router doesn\'t keep the conversation\'s agent (sticky off).',
    );
  }
  return router;
}


export async function transferConversationAgent(
  db: pg.Pool,
  input: TransferInput,
): Promise<TransferResult> {
  const { organizationId, conversationId, agenteDestinoId: agentDestinationId, motivo } = input;

  const { rows: conversations } = await db.query<ConversaRow>(
    `select channel_session_id, active_ai_agent_id
       from conversations
      where organization_id = $1 and id = $2`,
    [organizationId, conversationId],
  );
  const conversation = conversations[0];
  if (conversation === undefined) {
    throw new AgentTransferRejected(
      'conversa_nao_encontrada',
      'Conversation not found in this organization.',
    );
  }

  if (conversation.active_ai_agent_id === agentDestinationId) {
    throw new AgentTransferRejected(
      'ja_esta_no_agente',
      'The conversation is already with this agent.',
    );
  }

  const roteador = await handoffRouter(
    db,
    organizationId,
    conversationId,
    conversation.channel_session_id,
  );

  const destino = await loadPublishedAgentConfigById(db, organizationId, agentDestinationId);
  if (destino === null) {
    throw new AgentTransferRejected(
      'agente_inexistente',
      'The destination agent doesn\'t exist in this organization or has no published version.',
    );
  }
  if (destino.pausedAt) {
    throw new AgentTransferRejected(
      'agente_pausado',
      'The destination agent is paused — with it the conversation would get no reply.',
    );
  }

  const member = roteador.members.find((m) => m.agentId === agentDestinationId);
  if (member === undefined) {
    throw new AgentTransferRejected(
      'agente_fora_do_roteador',
      'The destination agent isn\'t a member of this number\'s router.',
    );
  }
  const routerId = roteador.id;
  const intentName = member.intentName;


  const { rowCount } = await db.query(
    `with destino as (
       update conversations
          set active_ai_agent_id = $3, active_intent = $4, active_agent_set_at = now(),
              active_agent_transfer_at = now()
        where organization_id = $1 and id = $2
        returning id
     )
     insert into ai_router_decisions
       (organization_id, router_id, conversation_id, intent_name, confidence, agent_id,
        outcome, job_id, source, previous_agent_id, reason, requested_by)
     select $1, $5, d.id, $4, null, $3,
            'transferred', $6, 'action', $7, $8, $9
       from destino d`,
    [
      organizationId,
      conversationId,
      agentDestinationId,
      intentName,
      routerId,
      input.jobId ?? null,
      conversation.active_ai_agent_id,
      TRANSFER_REASON_DB[motivo],
      input.solicitadoPor ?? null,
    ],
  );
  if ((rowCount ?? 0) === 0) {
    // A conversa sumiu entre a leitura e a escrita (RLS/delete concorrente). A
    // trilha não nasceu junto, então nada foi gravado.
    throw new AgentTransferRejected(
      'conversa_nao_encontrada',
      'Conversation not found in this organization.',
    );
  }

  logger.info('conversa passada para outro agente de IA', {
    organization_id: organizationId,
    conversation_id: conversationId,
    router_id: routerId,
    agente_anterior_id: conversation.active_ai_agent_id,
    agente_destino_id: agentDestinationId,
    intent: intentName,
    motivo,
    solicitado_por: input.solicitadoPor ?? null,
  });

  return {
    agenteAnteriorId: conversation.active_ai_agent_id,
    agenteDestinoId: agentDestinationId,
    intentName,
    routerId,
  };
}


export async function agentToAgentHandoffTool(
  db: pg.Pool,
  ctx: {
    organizationId: string;
    conversationId: string;
    channelSessionId: string;
    agenteAtualId: string;
    jobId: string;
    noteRunError: (err: Error) => void;
  },
) {
  let roteador: LoadedRouter;
  try {
    roteador = await handoffRouter(db, ctx.organizationId, ctx.conversationId, ctx.channelSessionId);
  } catch (err) {
    if (err instanceof AgentTransferRejected) return null;
    throw err;
  }
  const destinations = roteador.members.filter((m) => m.agentId !== ctx.agenteAtualId);
  const [first, ...remaining] = destinations.map((m) => m.intentName);
  if (first === undefined) return null;
  const byIntent = new Map<string, RouterMember>(destinations.map((m) => [m.intentName, m]));

  return tool({
    description:
      `Hands this conversation to another AI agent on this number. From the customer's next message on, the chosen agent is the one who replies. Use it only when the subject clearly belongs to another agent in the list, and tell the customer first. Available agents:
${destinations.map((m) => `- ${m.intentName}: ${m.intentDescription}`).join('\n')}`,
    inputSchema: z.object({
      destino: z.enum([first, ...remaining]).describe('the intent of the agent that should take over the conversation'),
    }),
    execute: async ({ destino }: { destino: string }) => {
      const memberLocal = byIntent.get(destino);
      if (memberLocal === undefined) {
        return { ok: false, error: { code: 'agente_fora_do_roteador', message: 'Destination not in the list.' } };
      }
      try {
        await transferConversationAgent(db, {
          organizationId: ctx.organizationId,
          conversationId: ctx.conversationId,
          agenteDestinoId: memberLocal.agentId,
          motivo: 'pedido_do_agente',
          solicitadoPor: null,
          jobId: ctx.jobId,
        });
        return {
          ok: true,
          status: 'transferida',
          message:
            `Conversation handed to the agent "${destino}", who replies from the customer's next message on. If you haven't told the customer yet, tell them now and end the turn.`,
        };
      } catch (err) {
        if (err instanceof AgentTransferRejected) {
          return { ok: false, error: { code: err.codigo, message: err.message } };
        }
        ctx.noteRunError(err instanceof Error ? err : new Error(String(err)));
        return {
          ok: false,
          error: { code: 'internal_error', message: 'internal error handing over the conversation — keep serving.' },
        };
      }
    },
  });
}
