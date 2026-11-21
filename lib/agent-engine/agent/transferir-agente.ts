/**
 * A AÇÃO EXPLÍCITA DE PASSAR A CONVERSA DE UM AGENTE DE IA PARA OUTRO — no
 * MESMO número (#3770).
 */
import type pg from 'pg';
import { z } from 'zod';

import { logger } from '@/lib/logger';

import { tool } from '../edge/llm/run-model-call';
import { loadPublishedAgentConfigById } from './agent-config';
import { agenteDaCampanhaDaConversa } from './agente-da-campanha';
import { loadActiveRouter, type LoadedRouter, type RouterMember } from './router-config';

/**
 * POR QUE a passagem aconteceu — vocabulário FECHADO, espelhado no CHECK da
 * migration 9064. Nada de texto livre:
 */
export const MOTIVOS_DA_TRANSFERENCIA_DE_AGENTE = [
  'pedido_do_agente',
  'pedido_do_operador',
  'regra_de_automacao',
] as const;
export type MotivoDaTransferenciaDeAgente =
  (typeof MOTIVOS_DA_TRANSFERENCIA_DE_AGENTE)[number];

/**
 * Os códigos de recusa. Cada um vira uma mensagem para quem chamou — e todos
 * garantem a MESMA coisa: NADA é escrito (nem sticky, nem linha de trilha).
 */
export const CODIGOS_DE_RECUSA_DA_TRANSFERENCIA = [
  /** A conversa não existe nesta organização. */
  'conversa_nao_encontrada',
  /** O número da conversa não tem roteador ativo: o turno escolhe o agente do número. */
  'sem_roteador',
  /** O roteador não guarda o agente da conversa (sticky desligado). */
  'roteador_sem_sticky',
  /** O roteador escolhe pelo telefone de quem escreve, antes do agente da conversa. */
  'roteador_por_remetente',
  /** A conversa nasceu de campanha com agente publicado: é ele quem atende. */
  'conversa_de_campanha',
  /** O agente não existe, está arquivado, está fora da organização ou não tem versão publicada. */
  'agente_inexistente',
  /** O agente está pausado: o turno sairia calado. */
  'agente_pausado',
  /** O agente não é membro do roteador ativo deste número. */
  'agente_fora_do_roteador',
  /** A conversa já está com esse agente — passar de novo não é uma decisão. */
  'ja_esta_no_agente',
] as const;
export type CodigoDeRecusaDaTransferencia =
  (typeof CODIGOS_DE_RECUSA_DA_TRANSFERENCIA)[number];

/**
 * Recusa da ação. É `Error` de propósito: quem chama decide o status HTTP, e um
 * `try/catch` genérico não confunde a recusa com falha de banco.
 */
export class TransferenciaDeAgenteRecusada extends Error {
  constructor(
    readonly codigo: CodigoDeRecusaDaTransferencia,
    mensagem: string,
  ) {
    super(mensagem);
    this.name = 'TransferenciaDeAgenteRecusada';
  }
}

export interface EntradaDaTransferencia {
  organizationId: string;
  conversationId: string;
  agenteDestinoId: string;
  motivo: MotivoDaTransferenciaDeAgente;
  /** Quem pediu, quando foi uma pessoa (uuid do usuário). O agente em turno não manda. */
  solicitadoPor?: string | null;
  /** O job do turno, quando a ação nasceu dentro de um turno (correlação). */
  jobId?: string | null;
}

export interface ResultadoDaTransferencia {
  /** O sticky que a conversa tinha — `null` = a conversa ainda não tinha agente ativo. */
  agenteAnteriorId: string | null;
  agenteDestinoId: string;
  /** A intenção do membro de destino no roteador. */
  intentName: string;
  routerId: string;
}

interface ConversaRow {
  channel_session_id: string | null;
  active_ai_agent_id: string | null;
}

/**
 * O roteador está no modo de regras por remetente: o turno escolhe o agente pelo
 * telefone de quem escreve, ANTES de olhar o agente fixo da conversa.
 */
export function roteadorPorRemetente(router: LoadedRouter): boolean {
  return router.senderRoutes !== undefined &&
    (!Array.isArray(router.senderRoutes) || router.senderRoutes.length > 0);
}

/**
 * O roteador em que a passagem VALE para esta conversa — ou a recusa que diz por
 * que o turno seguinte não a respeitaria.
 */
export async function roteadorDaPassagem(
  db: pg.Pool,
  organizationId: string,
  conversationId: string,
  channelSessionId: string | null,
): Promise<LoadedRouter> {
  const router =
    channelSessionId === null ? null : await loadActiveRouter(db, organizationId, channelSessionId);
  if (router === null) {
    throw new TransferenciaDeAgenteRecusada(
      'sem_roteador',
      'This conversation\'s number has no active router — the number\'s agent is the one who replies.',
    );
  }
  if (roteadorPorRemetente(router)) {
    throw new TransferenciaDeAgenteRecusada(
      'roteador_por_remetente',
      'This number\'s router chooses the agent by the phone number of whoever writes.',
    );
  }
  const idDaCampanha = await agenteDaCampanhaDaConversa(db, organizationId, conversationId);
  if (idDaCampanha !== null && (await loadPublishedAgentConfigById(db, organizationId, idDaCampanha)) !== null) {
    throw new TransferenciaDeAgenteRecusada(
      'conversa_de_campanha',
      'The conversation came from a campaign with its own agent — that agent is the one who replies.',
    );
  }
  if (!router.sticky) {
    throw new TransferenciaDeAgenteRecusada(
      'roteador_sem_sticky',
      'This number\'s router doesn\'t keep the conversation\'s agent (sticky off).',
    );
  }
  return router;
}

/**
 * Passa a conversa para outro agente de IA do MESMO número, de forma
 * determinística, e registra a decisão.
 */
export async function transferirAgenteDaConversa(
  db: pg.Pool,
  entrada: EntradaDaTransferencia,
): Promise<ResultadoDaTransferencia> {
  const { organizationId, conversationId, agenteDestinoId, motivo } = entrada;

  const { rows: conversas } = await db.query<ConversaRow>(
    `select channel_session_id, active_ai_agent_id
       from conversations
      where organization_id = $1 and id = $2`,
    [organizationId, conversationId],
  );
  const conversa = conversas[0];
  if (conversa === undefined) {
    throw new TransferenciaDeAgenteRecusada(
      'conversa_nao_encontrada',
      'Conversation not found in this organization.',
    );
  }

  if (conversa.active_ai_agent_id === agenteDestinoId) {
    throw new TransferenciaDeAgenteRecusada(
      'ja_esta_no_agente',
      'The conversation is already with this agent.',
    );
  }

  const roteador = await roteadorDaPassagem(
    db,
    organizationId,
    conversationId,
    conversa.channel_session_id,
  );

  const destino = await loadPublishedAgentConfigById(db, organizationId, agenteDestinoId);
  if (destino === null) {
    throw new TransferenciaDeAgenteRecusada(
      'agente_inexistente',
      'The destination agent doesn\'t exist in this organization or has no published version.',
    );
  }
  if (destino.pausedAt) {
    throw new TransferenciaDeAgenteRecusada(
      'agente_pausado',
      'The destination agent is paused — with it the conversation would get no reply.',
    );
  }

  const membro = roteador.members.find((m) => m.agentId === agenteDestinoId);
  if (membro === undefined) {
    throw new TransferenciaDeAgenteRecusada(
      'agente_fora_do_roteador',
      'The destination agent isn\'t a member of this number\'s router.',
    );
  }
  const routerId = roteador.id;
  const intentName = membro.intentName;

  // UMA escrita: o sticky e a linha de trilha nascem juntos, ou nada nasce.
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
        outcome, job_id, origem, agente_anterior_id, motivo, solicitado_por)
     select $1, $5, d.id, $4, null, $3,
            'transferred', $6, 'acao', $7, $8, $9
       from destino d`,
    [
      organizationId,
      conversationId,
      agenteDestinoId,
      intentName,
      routerId,
      entrada.jobId ?? null,
      conversa.active_ai_agent_id,
      motivo,
      entrada.solicitadoPor ?? null,
    ],
  );
  if ((rowCount ?? 0) === 0) {
    // A conversa sumiu entre a leitura e a escrita (RLS/delete concorrente). A
    // trilha não nasceu junto, então nada foi gravado.
    throw new TransferenciaDeAgenteRecusada(
      'conversa_nao_encontrada',
      'Conversation not found in this organization.',
    );
  }

  logger.info('conversa passada para outro agente de IA', {
    organization_id: organizationId,
    conversation_id: conversationId,
    router_id: routerId,
    agente_anterior_id: conversa.active_ai_agent_id,
    agente_destino_id: agenteDestinoId,
    intent: intentName,
    motivo,
    solicitado_por: entrada.solicitadoPor ?? null,
  });

  return {
    agenteAnteriorId: conversa.active_ai_agent_id,
    agenteDestinoId,
    intentName,
    routerId,
  };
}

/**
 * A ferramenta `transfer_to_agent` do agente em turno — o consumidor da ação
 * com motivo `pedido_do_agente`.
 */
export async function ferramentaDePassagemEntreAgentes(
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
    roteador = await roteadorDaPassagem(db, ctx.organizationId, ctx.conversationId, ctx.channelSessionId);
  } catch (err) {
    if (err instanceof TransferenciaDeAgenteRecusada) return null;
    throw err;
  }
  const destinos = roteador.members.filter((m) => m.agentId !== ctx.agenteAtualId);
  const [primeiro, ...demais] = destinos.map((m) => m.intentName);
  if (primeiro === undefined) return null;
  const porIntencao = new Map<string, RouterMember>(destinos.map((m) => [m.intentName, m]));

  return tool({
    description:
      `Hands this conversation to another AI agent on this number. From the customer's next message on, the chosen agent is the one who replies. Use it only when the subject clearly belongs to another agent in the list, and tell the customer first. Available agents:
${destinos.map((m) => `- ${m.intentName}: ${m.intentDescription}`).join('\n')}`,
    inputSchema: z.object({
      destino: z.enum([primeiro, ...demais]).describe('the intent of the agent that should take over the conversation'),
    }),
    execute: async ({ destino }: { destino: string }) => {
      const membro = porIntencao.get(destino);
      if (membro === undefined) {
        return { ok: false, error: { code: 'agente_fora_do_roteador', message: 'Destination not in the list.' } };
      }
      try {
        await transferirAgenteDaConversa(db, {
          organizationId: ctx.organizationId,
          conversationId: ctx.conversationId,
          agenteDestinoId: membro.agentId,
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
        if (err instanceof TransferenciaDeAgenteRecusada) {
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
