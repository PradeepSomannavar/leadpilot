import {claimOfJob,type JobClaim} from "../queue/claim";
import {resultadoDoEnvioDoFollowup} from "../edge/crm/send-ledger";
import { parseServiceBoundary } from "@/lib/atendimento/fronteira";
import { requireCurrentServiceBoundary } from "@/lib/atendimento/fronteira-server";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";
/**
 * Handler do job `followup_turn` (F3-03; blueprint 1.3) — a peça BUILD da
 * continuidade. A F3-01 (cron persistente) dispara e a F3-02 (tool schedule_followup)
 * agenda a promessa; aqui, NO DISPARO, o harness COMPUTA o delta temporal e injeta o
 * bloco de re-entrada ANTES do turno: "passaram N dias desde a última resposta, você
 * prometeu X, motivo Y, a última coisa que o lead disse foi Z". É a lacuna confirmada
 * em OpenClaw/Hermes que transforma continuação fria em retomada natural.
 *
 * Reusa runAgentTurn (F2-09) por inteiro — sessão fresca, loop de tools, checkpoint,
 * veto. A diferença no PROMPT é a abertura: o bloco temporal entra no SUFIXO (messages),
 * DEPOIS do prefixo cacheável (system do playbook + tools — F2-17), então não
 * invalida o cache org-wide. O delta é RELATIVO ao now do run (clock injetável),
 * nunca persistido estático.
 *
 * A outra diferença é o PONTO DE IA: a chamada principal de um job `followup_turn`
 * sai como `followup_turn`, não `agent_turn` (o turno decide pelo `kind` do job, em
 * `executarTurnoDoAgente`). É o que deixa o painel de provedores escolher um modelo
 * só para o follow-up — sem escolha, vale o da versão publicada, como antes — e o
 * que separa o custo dele em `llm_calls`.
 *
 * Ids de envio (conversa + número) vêm da ROW do lead no harness (fonte confiável),
 * NUNCA do payload do modelo — o cron só carrega o snapshot da promessa (F3-02).
 */
import { z } from 'zod';
import type pg from 'pg';

import { withFields } from '../obs/logger';
import type { JobRow } from '../queue/queue';
import {
  getLeadContext,
  textoDoClienteNaUltimaMensagem,
  type LeadContext,
  type LeadContextMessage,
} from '../edge/crm/get-lead-context';
import { WahaChannelAdapter } from '../edge/channel/waha-adapter';
import { applySendOutcome } from '../edge/crm/send-message';
import { runBeforeSend } from '../guardrails/before-send';
import { definicaoNaConexao } from '@/lib/channels/linha-do-espelho';
import { estadoDaJanela } from '@/lib/channels/janela';
import { renderTemplateBody } from '@/lib/channels/meta/render-template';
import { contextoDoContato, renderizarTextoDeFollowup } from '@/lib/automation/texto-do-followup';
import { classificarMidiaComLegenda, type TipoDeMidiaComLegenda } from '@/lib/messaging/media/midia-com-legenda';
import { isStatusSendable } from '@/lib/channels/meta/template-binding';
import { deriveTemplateContract } from '@/lib/channels/meta/template-contract';
import {
  resolverVariaveisDoModelo,
  variaveisDoModeloSchema,
  type VariaveisDoModelo,
} from '@/lib/channels/meta/variaveis-do-fluxo';
import { nomeDoContato } from '@/lib/contacts/rotulo-do-contato';
import { camadaLigada, lerCamadasDaOrg } from '../guardrails/camadas-da-org';
import { classifyPromise } from '../guardrails/promise/semantic';
import { scheduleCronJob } from '../cron/scheduler';
import { janelaDeEnvioAberta, proximaAberturaDaJanela } from '../pacing/engine';
import { loadChannelKnobs } from '../pacing/store';
import {
  JobSettledError,
  ritualBlocks,
  runAgentTurn,
  type InboundTurnDeps,
  type LeadCheckpointRow,
} from './inbound-turn';
import { isLeadInHandoff } from './human-handoff';
import { AgendaPuladoError, MOTIVO_DO_PULO, decidirNoEnvio } from '@/lib/agenda/escolha-no-envio';
import { escolhaDoFluxoPg } from '@/lib/agenda/escolha-no-envio-leitura';
import { protecaoAgendaPg } from '@/lib/agenda/protecao-followup';
import { aplicarPessoaNoComandoAoTurno } from '@/lib/followup/pessoa-no-comando-no-turno';
import { liberaEnvioComODono } from '@/lib/followup/envio-com-o-dono';
import { fusoDaOrganizacao } from './fuso-da-org';
import {
  followupPublicadoDoEnrollment,
  proximaAberturaDoFollowup,
} from './janela-de-followup';
import type { LeadStateRow } from './lead-state';
import { loadReentryTemplate, pickReentryVariant } from './reentry-template';
import {
  classifyFollowupReply,
  planFollowupTiming,
  type EsperaParaPlanejar,
  type PropostaDeEsperaBruta,
} from './followup-flow-classify';
import { consultarJevNoFollowup } from '@/lib/ai/decisao/followup';
import { enviarComSaidaConfiguravel } from "@/lib/prospecting/saida-configuravel";
import { redacaoQuePassaNaJanela } from "@/lib/followup/variacoes-do-passo";
import { loadRecentCopies, loadSpinningKnobs } from "../spinning/store";
import { carregarBlocoDoNegocio } from './negocio-do-followup';


const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;


const WAIT_BY_REPETITION_MS = HOUR_MS;
const MAX_DEFERRALS_BY_REPETITION = 3;


export const followupTurnPayloadSchema = z
  .object({
    reason: z.string().optional(),
    promise: z.string().optional(),
    promised_at: z.string().optional(),
    context_snapshot: z.string().nullable().optional(),



    mode: z.enum(['agent', 'template']).optional(),




    followup_enrollment_id: z.string().uuid().optional(),
    node_id: z.string().min(1).optional(),
    purpose: z.enum(['send_message', 'classify', 'plan_timing']).optional(),
    prompt_hint: z.string().optional(),

    fixed_body: z.string().min(1).max(4000).optional(),

    fixed_variacoes: z.array(z.string().min(1).max(4000)).max(10).optional(),

    fixed_media_url: z.string().url().max(2000).optional(),

    template_id: z.string().uuid().optional(),

    template_values: variaveisDoModeloSchema.optional(),

    fallback_template_id: z.string().uuid().optional(),
    volta_index: z.number().int().optional(),
    volta_total: z.number().int().optional(),
    classes: z.array(z.string()).optional(),
    hint: z.string().optional(),

    waits: z
      .array(
        z.object({
          node_id: z.string().min(1),
          label: z.string(),
          min_ms: z.number().int(),
          max_ms: z.number().int(),
          guidance: z.string().optional(),
        }),
      )
      .optional(),
  })
  .passthrough();


export type FollowupFlowTurnResult =
  | { kind: 'sent' }
  | { kind: 'skipped'; reason: string }
  | { kind: 'classified'; class: string }
  /** Classificar sem resposta ao envio do fluxo: nada a concluir, só o rastro da espera. */
  | { kind: 'awaiting_reply' }
  /** O envio ficou estacionado até `until` (janela fechada) — nem saiu, nem foi recusado. */
  | { kind: 'deferred'; until: Date; reason: string }
  | { kind: 'planned'; propostas: PropostaDeEsperaBruta[]; modelo: string };


export interface FollowupTurnDeps extends InboundTurnDeps {
  completeFollowupTurn?: (
    pool: pg.Pool,
    input: { organizationId: string; enrollmentId: string; nodeId: string; jobId?: string; jobClaim?:JobClaim; result: FollowupFlowTurnResult },
  ) => Promise<void>;
}


function humanizeElapsed(ms: number): string {
  if (ms >= DAY_MS) {
    const days = Math.floor(ms / DAY_MS);
    return days === 1 ? '1 day' : `${days} dias`;
  }
  if (ms >= HOUR_MS) {
    const hours = Math.floor(ms / HOUR_MS);
    return hours === 1 ? '1 hour' : `${hours} horas`;
  }
  return 'less than an hour';
}


export function buildTemporalBlock(input: {
  now: Date;
  reason?: string | undefined;
  promise?: string | undefined;
  promisedAt?: string | undefined;
  lastInbound: { body: string; sentAt: string } | null;
}): string {
  const parts: string[] = [];

  if (input.lastInbound !== null) {
    const elapsedMs = input.now.getTime() - Date.parse(input.lastInbound.sentAt);
    parts.push(
      Number.isNaN(elapsedMs)
        ? 'You\'re resuming contact with the lead after the agreed interval.'
        : `${humanizeElapsed(Math.max(0, elapsedMs))} have passed since the lead's last reply.`,
    );
  } else {
    parts.push('You\'re resuming contact with the lead; there\'s no recent reply recorded in the conversation.');
  }

  const promise = input.promise?.trim();
  if (promise) {
    parts.push(
      input.promisedAt ? `You promised: ${promise} (for ${input.promisedAt}).` : `You promised: ${promise}.`,
    );
  }

  const reason = input.reason?.trim();
  if (reason) {
    parts.push(`Follow-up reason: ${reason}.`);
  }

  if (input.lastInbound !== null) {
    parts.push(`The last thing the lead said was: "${input.lastInbound.body}".`);
  }

  return parts.join(' ');
}


function buildFollowupOpeningMessage(
  temporalBlock: string,
  previous: LeadCheckpointRow | null,
  leadState: LeadStateRow | null,
  context: LeadContext,
  notesIndexBlock: string,
  projects = false,
): string {
  return [
    'Scheduled follow-up: you had agreed to get back to this lead — there has been NO new message from them since then.',
    '',
    '## Follow-up timing context',
    temporalBlock,
    '',
    ...ritualBlocks(previous, leadState, context, notesIndexBlock, projects),
    '',
    'Resume the conversation naturally using the send_message tool — NEVER write the reply as direct text',
    '(text outside a tool is discarded by the runtime). Use get_lead_context if you need to reread the context.',
    'Was there REAL progress in the pipeline this turn? Mark it with update_lead_state (only the next valid stage).',
    'Did you learn something lasting about the lead? Save it with save_lead_note (the headline goes into the memory index).',
  ].join('\n');
}


export function buildFlowStepOpeningMessage(
  temporalBlock: string,
  ritual: string[],
  dealBlock: string,
  promptHint: string | undefined,
): string {
  const partsLocal = [
    'Step of a follow-up flow: the team set up this message to go out now. Don\'t assume',
    'a conversation or agreement that isn\'t in the history below — if the history is empty, this is the first contact.',
    '',
    '## Follow-up timing context',
    temporalBlock,
    '',
    ...ritual,
    '',
  ];
  if (dealBlock !== '') partsLocal.push(dealBlock, '');
  partsLocal.push(
    'Write the message using the send_message tool — NEVER write the reply as direct text',
    '(text outside a tool is discarded by the runtime). Use get_lead_context if you need to reread the context.',
    'Was there REAL progress in the pipeline this turn? Mark it with update_lead_state (only the next valid stage).',
    'Did you learn something lasting about the lead? Save it with save_lead_note (the headline goes into the memory index).',
  );
  if (promptHint) partsLocal.push('', '## Guidance for the flow step', promptHint);
  return partsLocal.join('\n');
}


function lastInboundOf(context: LeadContext): { body: string; sentAt: string } | null {
  for (let i = context.messages.length - 1; i >= 0; i -= 1) {
    const m = context.messages[i]!;
    if (m.direction === 'inbound') {
      return { body: m.body, sentAt: m.sent_at };
    }
  }
  return null;
}


function lastInboundSinceLastOutbound(context: LeadContext): LeadContextMessage | null {
  let lastOutboundAt: number | null = null;
  for (const m of context.messages) {
    if (m.direction === 'outbound') lastOutboundAt = Date.parse(m.sent_at);
  }
  for (let i = context.messages.length - 1; i >= 0; i -= 1) {
    const m = context.messages[i]!;
    if (m.direction === 'inbound') {
      const at = Date.parse(m.sent_at);
      return lastOutboundAt === null || at > lastOutboundAt ? m : null;
    }
  }
  return null;
}


async function sendOfFlowClosedIn(pool: pg.Pool, orgId: string, enrollmentId: string): Promise<Date | null> {
  const { rows } = await pool.query<{ fechado_em: Date | null }>(
    `select max(created_at) as fechado_em from followup_enrollment_events
      where organization_id = $1 and enrollment_id = $2 and event_type = 'action_sent'`,
    [orgId, enrollmentId],
  );
  return rows[0]?.fechado_em ?? null;
}

/**
 * A resposta do lead ao envio DO FLUXO: a última inbound com texto depois da
 * mensagem que o fluxo mandou — mesmo que o agente ou uma pessoa tenha
 * respondido no meio. "Depois do último outbound de qualquer um"
 * (`lastInboundSinceLastOutbound`) perdia exatamente o caso comum numa
 * organização com agente ativo: o lead responde, o agente responde antes de o
 * job de classificar rodar, e a resposta some — o fluxo saía por "sem resposta"
 * com o cliente tendo respondido.
 *
 * A mensagem do fluxo é o último outbound até `envioFechadoEm` (o passo de envio
 * fecha DEPOIS de a mensagem sair). A POSIÇÃO no histórico decide, não o
 * horário: `sent_at` aqui vem truncado no segundo, e a resposta que chega no
 * mesmo segundo do fechamento continua depois da mensagem na lista.
 *
 * Mídia usa o corpo que o contexto já compõe (transcrição/descrição quando
 * houver); inbound sem texto nenhum não vira pergunta ao modelo.
 *
 * ponytail: se a mensagem do fluxo saiu da janela do histórico (`historyLimit`),
 * vale o horário, no segundo — a resposta que chegou entre o envio e o
 * fechamento do passo fica de fora só nesse caso.
 */
function replyToSendOfFlow(context: LeadContext, sendClosedIn: Date): LeadContextMessage | null {
  const limit = sendClosedIn.getTime();
  const envio = context.messages.findLastIndex((m) => m.direction === 'outbound' && Date.parse(m.sent_at) <= limit);
  const floorLocal = Math.floor(limit / 1000) * 1000;
  const reply = context.messages
    .slice(envio + 1)
    .findLast((m) => m.direction === 'inbound' && m.body.trim() !== '' && (envio >= 0 || Date.parse(m.sent_at) >= floorLocal));
  return reply ?? null;
}


async function idFromReply(
  pool: pg.Pool,
  orgId: string,
  conversationId: string | null,
  replyLocal: LeadContextMessage,
): Promise<string | null> {
  if (conversationId === null) return null;
  const { rows } = await pool.query<{ id: string }>(
    `select id from messages
      where organization_id = $1 and conversation_id = $2 and direction = 'inbound' and body = $3
        and sent_at >= $4::timestamptz and sent_at < $4::timestamptz + interval '1 second'
      order by sent_at desc, id desc
      limit 1`,
    [orgId, conversationId, replyLocal.body, replyLocal.sent_at],
  );
  return rows[0]?.id ?? null;
}

/**
 * Handler de `followup_turn` para o registry do daemon (main.ts). Resolve os ids de
 * envio da row do lead (nunca do payload) e injeta o bloco temporal no sufixo antes
 * de delegar ao núcleo compartilhado do run (runAgentTurn).
 */
export function createFollowupTurnHandler(deps: FollowupTurnDeps) {
  return async (job: JobRow, pool: pg.Pool, ctx: { workerId: string }): Promise<void> => {
    const tenantId = job.organization_id;
    const leadId = job.contact_id;
    if (leadId === null) {
      throw new Error('followup_turn job without contact_id — the queue\'s CHECK should prevent it');
    }
    const payload = followupTurnPayloadSchema.parse(job.payload);

    const boundary = parseServiceBoundary(job.payload.service_boundary);
    await requireCurrentServiceBoundary(pool, boundary);
    const { rows: targetRows } = await pool.query<{ channel_session_id: string; archived_at: string | null; canal_desativado: string | null }>(
      `select c.channel_session_id, to_jsonb(cs)->>'archived_at' as archived_at, to_jsonb(cs)->'metadata'->>'disabled' as canal_desativado from conversations c
       join channel_sessions cs on cs.id=c.channel_session_id and cs.organization_id=c.organization_id
       where c.organization_id=$1 and c.id=$2 and c.contact_id=$3`,
      [tenantId, boundary!.conversation_id, leadId]);
    if (!targetRows[0]) throw new Error('source conversation unavailable');
    if (targetRows[0].archived_at) throw new Error('channel archived');

    //






    //





    if (targetRows[0].canal_desativado === 'true') {
      deps.log?.info('followup_turn: canal desativado — turno consumido sem rodar', {
        job_id: job.id,
        tenant_id: tenantId,
        lead_id: leadId,
        motivo: 'canal_desativado',
      });
      return;
    }
    const target: ReentrySendTarget = { tenantId, leadId, conversationId: boundary!.conversation_id, channelSessionId: targetRows[0]!.channel_session_id };

    // A INSCRIÇÃO PRECISA ESTAR VIVA ANTES DE QUALQUER EFEITO. O turno já
    // enfileirado sobrevive ao fluxo: apagar o fluxo pela rota apaga as
    // inscrições (#1913) e o `cron_jobs` do adiamento para a janela continua de
    // pé, mas a checagem de atualidade só rodava no `complete` — DEPOIS do
    // envio. A mensagem de um fluxo apagado saía calada, e o job terminava
    // `done`. A MESMA régua do caminho inline (`enviarTextoFixoPendente`,
    // `lib/followup/enviar-texto-fixo.ts`): inscrição existente, no MESMO nó, e
    // em estado que anda (`active`/`waiting_reply`). Fora disso o turno termina
    // sem tocar a cadeia; o worker fecha o job como `done` no caminho normal.
    //
    // `node_id` ausente NÃO é descartado aqui de propósito: payload de fluxo
    // sem nó é defeito de programação e segue falhando alto em
    // `runFlowDrivenTurn`, como falhava.
    if (payload.followup_enrollment_id !== undefined && payload.node_id !== undefined) {




      if (payload.purpose === 'send_message') {
        const agora = (deps.clock ?? ((): Date => new Date()))();
        const person = await aplicarPessoaNoComandoAoTurno(
          pool,
          {
            organizationId: tenantId,
            enrollmentId: payload.followup_enrollment_id,
            nodeId: payload.node_id,
            contactId: leadId,
            passoDeTexto: payload.fixed_body !== undefined || payload.template_id !== undefined,
          },
          agora,
        );
        if (person !== null) {
          withFields(deps.log, {
            job_id: job.id,
            tenant_id: tenantId,
            lead_id: leadId,
            enrollment_id: payload.followup_enrollment_id,
          }).info('turno de fluxo não fala por cima de quem assumiu a conversa', {
            inscricao: person.kind,
            ...(person.kind === 'adiada' ? { next_run_at: person.ate.toISOString() } : {}),
          });
        }
        if (person?.kind === 'adiada') {
          const complete = deps.completeFollowupTurn;
          if (!complete) {
            throw new Error(
              'step postponed by a person in control without completeFollowupTurn — the enrollment wouldn\'t know about the postponement',
            );
          }
          await rescheduleReentry(pool, { tenantId, leadId, jobId: job.id, at: person.ate, payload: job.payload });
          await complete(pool, {
            jobId: job.id,
            jobClaim: claimOfJob(job),
            organizationId: tenantId,
            enrollmentId: payload.followup_enrollment_id,
            nodeId: payload.node_id,
            result: { kind: 'deferred', until: person.ate, reason: 'pessoa_no_comando' },
          });
          return;
        }
      }
      const { rows: enrollmentRows } = await pool.query<{ current_node_id: string; status: string }>(
        `select current_node_id, status from followup_enrollments where organization_id = $1 and id = $2 limit 1`,
        [tenantId, payload.followup_enrollment_id],
      );
      const enrollment = enrollmentRows[0];
      const live =
        enrollment !== undefined &&
        enrollment.current_node_id === payload.node_id &&
        (enrollment.status === 'active' || enrollment.status === 'waiting_reply');
      if (!live) {
        withFields(deps.log, {
          job_id: job.id,
          tenant_id: tenantId,
          lead_id: leadId,
          enrollment_id: payload.followup_enrollment_id,
        }).info('turno de fluxo descartado — a inscrição não está mais viva', {
          motivo: enrollment === undefined ? 'inscricao_ausente' : 'fora_do_no_ou_encerrada',
          status: enrollment?.status ?? null,
          no_do_payload: payload.node_id,
          no_atual: enrollment?.current_node_id ?? null,
        });

        //











        //




        // `auth.uid()`, o gatilho `fn_followup_generation_write` deixa o

        if (
          enrollment !== undefined &&
          enrollment.current_node_id === payload.node_id &&
          (enrollment.status === 'paused_handoff' || enrollment.status === 'paused_manual') &&
          payload.purpose === 'send_message'
        ) {
          await pool.query(
            `insert into followup_enrollment_events
               (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
             values ($1, $2, $3, 'turn_discarded', $4, $5)
             on conflict (enrollment_id, idempotency_key) where idempotency_key is not null do nothing`,
            [
              tenantId,
              payload.followup_enrollment_id,
              payload.node_id,
              { job_id: job.id, motivo: 'inscricao_pausada' },
              `${typeof job.payload.source_step_key === 'string' && job.payload.source_step_key !== ''
                ? job.payload.source_step_key
                : job.id}:descartado`,
            ],
          );
        }
        return;
      }
    }

    const clock = deps.clock ?? ((): Date => new Date());






    if (payload.followup_enrollment_id !== undefined && payload.purpose === 'send_message') {
      const followup = await followupPublicadoDoEnrollment(
        pool,
        tenantId,
        payload.followup_enrollment_id,
      );
      const sendWindow =
        typeof followup === 'object' && followup !== null
          ? (followup as { send_window?: unknown }).send_window
          : null;
      if (sendWindow !== null && sendWindow !== undefined) {
        const runLog = withFields(deps.log, {
          job_id: job.id,
          tenant_id: tenantId,
          lead_id: leadId,
          enrollment_id: payload.followup_enrollment_id,
        });
        const agora = clock();
        const fuso = await fusoDaOrganizacao(pool, tenantId, runLog);
        const nextOpening = proximaAberturaDoFollowup(followup, fuso, agora);
        if (nextOpening !== null) {
          const complete = deps.completeFollowupTurn;
          if (!complete || payload.node_id === undefined) {
            throw new Error(
              'follow-up postponed by its own window without completeFollowupTurn/node_id — the enrollment wouldn\'t know about the postponement',
            );
          }
          await rescheduleReentry(pool, {
            tenantId,
            leadId,
            jobId: job.id,
            at: nextOpening,
            payload: job.payload,
          });
          runLog.info('follow-up adiado pela janela própria do agente', {
            next_run_at: nextOpening.toISOString(),
            timezone: fuso,
          });
          // O adiamento VOLTA para o enrollment, como o da janela anti-ban em
          // `runFlowDrivenTurn`. Sem isto o motor lê a espera como worker morto:
          // o dead-man da ação esgota ~11h e marca `dead` um enrollment cujo
          // envio ia sair na abertura — e o padrão desta faixa (sexta 18h →
          // segunda 9h) já espera 63h.
          await complete(pool, {
            jobId: job.id,
            jobClaim: claimOfJob(job),
            organizationId: tenantId,
            enrollmentId: payload.followup_enrollment_id,
            nodeId: payload.node_id,
            result: { kind: 'deferred', until: nextOpening, reason: 'followup_send_window' },
          });
          return;
        }
      }
    }



    if (payload.followup_enrollment_id !== undefined) {
      try {
        await runFlowDrivenTurn(deps, job, pool, ctx, clock, target, {
          enrollmentId: payload.followup_enrollment_id,
          nodeId: payload.node_id,
          purpose: payload.purpose,
          promptHint: payload.prompt_hint,
          fixedBody: payload.fixed_body,
          fixedVariacoes: payload.fixed_variacoes,
          fixedMediaUrl: payload.fixed_media_url,
          templateId: payload.template_id,
          templateValues: payload.template_values,
          fallbackTemplateId: payload.fallback_template_id,
          voltaIndex: payload.volta_index,
          voltaTotal: payload.volta_total,
          classes: payload.classes,
          hint: payload.hint,
          waits: payload.waits,
        });
      } catch (err) {





        if (err instanceof OrgNaoOperanteError && payload.purpose === 'send_message') {
          await pool.query('select public.fn_followup_turno_descartado($1, $2)', [tenantId, job.id]);
        }
        throw err;
      }
      return;
    }




    if (payload.mode === 'template') {
      await runDeterministicReentry(deps, job, pool, ctx, clock, {
        tenantId,
        leadId,
        channelSessionId: target.channelSessionId,
        conversationId: target.conversationId,
      });
      return;
    }

    await runAgentTurn(deps, job, pool, ctx, {
      channelSessionId: target.channelSessionId,
      conversationId: target.conversationId,
      buildOpening: ({ previous, leadState, context, notesIndexBlock, projeta: projectsLocal }) => {
        const temporalBlock = buildTemporalBlock({
          now: clock(),
          reason: payload.reason,
          promise: payload.promise,
          promisedAt: payload.promised_at,
          lastInbound: lastInboundOf(context),
        });
        return buildFollowupOpeningMessage(temporalBlock, previous, leadState, context, notesIndexBlock, projectsLocal);
      },
    });
  };
}


type EnvioFixoDesfecho =
  | { kind: "sent" }
  | { kind: "deferred"; until: Date; reason: string }
  | { kind: "skipped" };

interface ReentrySendTarget {
  tenantId: string;
  leadId: string;
  channelSessionId: string;
  conversationId: string;
}


async function runFlowDrivenTurn(
  deps: FollowupTurnDeps,
  job: JobRow,
  pool: pg.Pool,
  ctx: { workerId: string },
  clock: () => Date,
  target: ReentrySendTarget,
  input: {
    enrollmentId: string;
    nodeId: string | undefined;
    purpose: 'send_message' | 'classify' | 'plan_timing' | undefined;
    promptHint: string | undefined;
    fixedBody: string | undefined;

    fixedVariacoes: string[] | undefined;

    fixedMediaUrl: string | undefined;
    templateId: string | undefined;
    templateValues: VariaveisDoModelo | undefined;
    fallbackTemplateId: string | undefined;
    voltaIndex: number | undefined;
    voltaTotal: number | undefined;
    classes: string[] | undefined;
    hint: string | undefined;
    waits: EsperaParaPlanejar[] | undefined;
  },
): Promise<void> {
  if (input.nodeId === undefined || input.purpose === undefined) {
    throw new Error('flow-driven followup_turn without node_id/purpose in the payload — incomplete engine payload');
  }
  const complete = deps.completeFollowupTurn;
  if (!complete) {
    throw new Error(
      'flow-driven followup_turn without completeFollowupTurn in the handler\'s deps — the bridge wasn\'t injected in the wiring (workers/agent-worker/main.ts)',
    );
  }
  const { enrollmentId, nodeId } = input;
  const runLog = withFields(deps.log, { job_id: job.id, tenant_id: target.tenantId, lead_id: target.leadId, enrollment_id: enrollmentId });

  if (input.purpose === 'send_message') {

    //





    //




    const selectionFromCalendar = await escolhaDoFluxoPg(pool, target.tenantId, enrollmentId);
    if (selectionFromCalendar === 'nao_enviar') {
      const decisionFromCalendar = decidirNoEnvio(
        await protecaoAgendaPg(pool, target.tenantId, target.leadId, clock()),
        selectionFromCalendar,
      );
      if (decisionFromCalendar.acao === 'pular') {
        runLog.info('passo do fluxo pulado — o contato tem horário marcado', {
          motivo: MOTIVO_DO_PULO,
          appointment_id: decisionFromCalendar.appointment_id,
          node_id: nodeId,
        });



        await complete(pool, {
          jobId: job.id,
          jobClaim: claimOfJob(job),
          organizationId: target.tenantId,
          enrollmentId,
          nodeId,
          result: { kind: 'skipped', reason: MOTIVO_DO_PULO },
        });
        return;
      }
    }
    let step = await resolveFlowSendBody(pool, target.tenantId, target.channelSessionId, target.leadId, input);






    if (
      step === null &&
      input.fallbackTemplateId !== undefined &&
      (await windowClosed(pool, target, clock()))
    ) {

      step = await resolveModelApproved(pool, target.tenantId, target.channelSessionId, input.fallbackTemplateId, {
        contactId: target.leadId,
        variaveis: undefined,
      });
    }
    if (step !== null && step.tipo === 'recusado') {
      runLog.info('passo do fluxo pulado — o modelo não pode sair', { motivo: step.motivo });
      await complete(pool, { jobId: job.id, jobClaim: claimOfJob(job), organizationId: target.tenantId, enrollmentId, nodeId, result: { kind: 'skipped', reason: step.motivo } });
      return;
    }
    if (step !== null) {





      if (step.tipo === 'texto' && step.midia !== undefined && (await windowClosed(pool, target, clock()))) {
        runLog.info('passo do fluxo pulado — mídia fora da janela de 24 h', { media_url: step.midia.url });
        await complete(pool, {
          jobId: job.id,
          jobClaim: claimOfJob(job),
          organizationId: target.tenantId,
          enrollmentId,
          nodeId,
          result: {
            kind: 'skipped',
            reason: 'This channel\'s 24-hour window is closed: outside it only an approved template can go out, and media with a caption is a free-form message. The media wasn\'t sent, and the text didn\'t go out on its own.',
          },
        });
        return;
      }

      let outcomeLocal: EnvioFixoDesfecho;
      try {
        outcomeLocal = await sendFixedOutbound(
          deps, job, pool, ctx, clock, target, step.body, false,
          step.tipo === 'modelo_aprovado' ? step.modelo : undefined,
          step.tipo === 'texto' ? step.midia : undefined,


          step.tipo === 'texto' ? step.variacoes : undefined,
        );
      } catch (err) {




        if (!(err instanceof AgendaPuladoError)) throw err;
        runLog.info('passo do fluxo pulado na guarda do envio — o contato tem horário marcado', {
          motivo: MOTIVO_DO_PULO,
          appointment_id: err.protection.appointment_id,
          node_id: nodeId,
        });
        await complete(pool, {
          jobId: job.id,
          jobClaim: claimOfJob(job),
          organizationId: target.tenantId,
          enrollmentId,
          nodeId,
          result: { kind: 'skipped', reason: MOTIVO_DO_PULO },
        });
        return;
      }







      if (outcomeLocal.kind === 'sent') {
        await complete(pool, { jobId:job.id,jobClaim:claimOfJob(job), organizationId: target.tenantId, enrollmentId, nodeId, result: { kind: 'sent' } });
      } else if (outcomeLocal.kind === 'skipped') {
        await complete(pool,{jobId:job.id,jobClaim:claimOfJob(job),organizationId:target.tenantId,enrollmentId,nodeId,result:{kind:'skipped',reason:'The sending was refused by the service rules.'}});
      } else {
        await complete(pool,{jobId:job.id,jobClaim:claimOfJob(job),organizationId:target.tenantId,enrollmentId,nodeId,result:{kind:'deferred',until:outcomeLocal.until,reason:outcomeLocal.reason}});
      }
      return;
    }
    // #3103 — A JANELA ANTI-BAN DO CANAL, ANTES DO TURNO DA IA. `runAgentTurn`
    // também adia fora da janela, mas só reagenda o job e lança
    // `JobSettledError`: o enrollment não fica sabendo, o motor lê a espera
    // como worker morto e o dead-man (~11h) mata a inscrição com
    // `action_turn_never_completed` antes da abertura. Medido em produção:
    // passo de IA enfileirado 21h com janela 9h–18h morria às 8h30. O adiamento
    // volta para o enrollment como o do texto fixo acima e o da janela própria.
    const openingAntiBan = await openingFromWindowOfTrigger(pool, target, clock(), runLog);
    if (openingAntiBan !== null) {
      await rescheduleReentry(pool, {
        tenantId: target.tenantId,
        leadId: target.leadId,
        jobId: job.id,
        at: openingAntiBan,
        payload: job.payload,
      });
      runLog.info('passo de IA do fluxo adiado pela janela anti-ban de envio', {
        next_run_at: openingAntiBan.toISOString(),
      });
      await complete(pool, {
        jobId: job.id,
        jobClaim: claimOfJob(job),
        organizationId: target.tenantId,
        enrollmentId,
        nodeId,
        result: { kind: 'deferred', until: openingAntiBan, reason: 'outside_window' },
      });
      return;
    }


    const dealBlockLocal = await carregarBlocoDoNegocio(pool, target.tenantId, target.leadId, runLog);
    await runAgentTurn(deps, job, pool, ctx, {
      channelSessionId: target.channelSessionId,
      conversationId: target.conversationId,
      buildOpening: ({ previous, leadState, context, notesIndexBlock, projeta: projectsLocal2 }) => {
        const temporalBlock = buildTemporalBlock({ now: clock(), lastInbound: lastInboundOf(context) });
        return buildFlowStepOpeningMessage(
          temporalBlock,
          ritualBlocks(previous, leadState, context, notesIndexBlock, projectsLocal2),
          dealBlockLocal,
          input.promptHint,
        );
      },
    });
    const result = await resultadoDoEnvioDoFollowup(pool,job.organization_id,job.id);
    await complete(pool, { jobId:job.id,jobClaim:claimOfJob(job), organizationId: target.tenantId, enrollmentId, nodeId, result });
    return;
  }

  if (input.purpose === 'classify') {
    const classes = input.classes ?? [];
    const fuso = await fusoDaOrganizacao(pool, target.tenantId, runLog);
    const context = await getLeadContext(pool, deps.crmCfg, { tenantId: target.tenantId, leadId: target.leadId, fuso }, {
      historyLimit: deps.knobs.historyLimit,
      maxTokens: deps.knobs.maxContextTokens,
    });
    if (!context.ok) {
      throw new Error(`flow classification turn failed in get_lead_context (${context.error.code})`);
    }
    const sendClosedInLocal = await sendOfFlowClosedIn(pool, target.tenantId, enrollmentId);


    const replyLocal2 =
      sendClosedInLocal === null
        ? lastInboundSinceLastOutbound(context.context)
        : replyToSendOfFlow(context.context, sendClosedInLocal);
    if (replyLocal2 === null) {








      runLog.info('classificação adiada — o lead ainda não respondeu; o nó segue esperando a resposta ou a carência', {
        node_id: nodeId,
      });
      await complete(pool, { jobId: job.id, jobClaim: claimOfJob(job), organizationId: target.tenantId, enrollmentId, nodeId, result: { kind: 'awaiting_reply' } });
      return;
    }



    const conversationFromReply = context.context.conversation_id;
    const jev = consultarJevNoFollowup(
      pool,
      {
        organizationId: target.tenantId,
        contactId: target.leadId,
        jobId: job.id,
        conversationId: conversationFromReply,
        mensagem: textoDoClienteNaUltimaMensagem([replyLocal2]),
        classes,
        ...(input.hint !== undefined ? { dica: input.hint } : {}),
        idDaMensagem: () => idFromReply(pool, target.tenantId, conversationFromReply, replyLocal2),
      },
      deps.jev,
    );
    const cls = await classifyFollowupReply(
      pool,
      deps.llmCfg,
      { tenantId: target.tenantId, leadId: target.leadId, jobId: job.id },
      {
        candidateText: replyLocal2.body,
        classes,
        ...(input.hint !== undefined ? { hint: input.hint } : {}),
        ...(deps.knobs.followupAi?.model !== undefined ? { model: deps.knobs.followupAi.model } : {}),
      },
      { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log: runLog },
    ).catch((errorLocal: unknown) => {


      jev.observar(null);
      throw errorLocal;
    });
    // O par só leva a saída DEPOIS de ela concluir o passo: se a conclusão cair,
    // o retry classifica de novo — e pode escolher outra —, e o par tem de ser
    // com a saída que moveu o fluxo, não com a desta tentativa.
    // ponytail: a conclusão que o motor descarta calada (o nó já andou por
    // outro job) ainda observa; o par que fica é o de quem gravou primeiro.
    await complete(pool, { jobId:job.id,jobClaim:claimOfJob(job), organizationId: target.tenantId, enrollmentId, nodeId, result: { kind: 'classified', class: cls } }).catch((errorLocal2: unknown) => {
      jev.observar(null);
      throw errorLocal2;
    });
    jev.observar(cls);
    return;
  }




  const waitsLocal = input.waits ?? [];
  if (waitsLocal.length === 0) {
    throw new Error('timing planning turn without waits in the payload — the engine only enqueues it when there\'s an adaptive wait');
  }
  const context = await getLeadContext(
    pool,
    deps.crmCfg,
    { tenantId: target.tenantId, leadId: target.leadId, fuso: await fusoDaOrganizacao(pool, target.tenantId, runLog) },
    { historyLimit: deps.knobs.historyLimit, maxTokens: deps.knobs.maxContextTokens },
  );
  if (!context.ok) {
    throw new Error(`flow timing planning turn failed in get_lead_context (${context.error.code})`);
  }
  const plan = await planFollowupTiming(
    pool,
    deps.llmCfg,
    { tenantId: target.tenantId, leadId: target.leadId, jobId: job.id },
    {
      context: context.context,
      esperas: waitsLocal,
      ...(deps.knobs.followupAi?.model !== undefined ? { model: deps.knobs.followupAi.model } : {}),
    },
    { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log: runLog, clock },
  );
  await complete(pool, {
    jobId:job.id,jobClaim:claimOfJob(job),
    organizationId: target.tenantId,
    enrollmentId,
    nodeId,
    result: { kind: 'planned', propostas: plan.propostas, modelo: plan.modelo },
  });
}

/**
 * Re-entrada DETERMINÍSTICA (F3-04): carrega o template ativo por ponteiro, escolhe a
 * variante do lead (hash — acc2) e a envia SEM LLM. Enviar continua sendo o sink
 * idempotente (F2-06) ATRÁS da cadeia de guardrails (F2-13): STOP/anti-ban/spinning
 * rodam igual ao caminho do agente — só o modelo é pulado ($0). Fora da janela
 * anti-ban o envio é RE-AGENDADO (nunca dropado — acc3).
 */
async function runDeterministicReentry(
  deps: InboundTurnDeps,
  job: JobRow,
  pool: pg.Pool,
  ctx: { workerId: string },
  clock: () => Date,
  target: ReentrySendTarget,
): Promise<void> {
  const template = await loadReentryTemplate(pool, target.tenantId);
  if (template === null) {
    throw new Error('deterministic re-entry with no template pointed for the tenant — publish a template and move the pointer');
  }

  await sendFixedOutbound(
    deps,
    job,
    pool,
    ctx,
    clock,
    target,
    pickReentryVariant(target.leadId, template.variants),
    true,
  );
}


function interpolateReturnOfPayload(
  text: string,
  index: number | undefined,
  total: number | undefined,
  contextLocal?: Record<string, unknown> | null,
): string {
  const withReturn =
    index === undefined || total === undefined
      ? text
      : text.replaceAll('{{volta}}', String(index)).replaceAll('{{voltas}}', String(total));
  return contextLocal ? renderizarTextoDeFollowup(withReturn, contextLocal) : withReturn;
}


type PassoSemIa =
  | {
      tipo: 'texto';
      body: string;
      midia?: MidiaComLegenda;

      variacoes?: string[];
    }
  | {
      tipo: 'modelo_aprovado';
      body: string;
      modelo: { name: string; language: string; values: Record<string, string> };
    }
  | { tipo: 'recusado'; motivo: string };


export type MidiaComLegenda = { url: string; type: TipoDeMidiaComLegenda; mime: string };

async function resolveFlowSendBody(
  pool: pg.Pool,
  tenantId: string,
  channelSessionId: string,

  contactId: string,
  input: {
    fixedBody: string | undefined;

    fixedVariacoes: string[] | undefined;

    fixedMediaUrl: string | undefined;
    templateId: string | undefined;
    templateValues: VariaveisDoModelo | undefined;
    voltaIndex: number | undefined;
    voltaTotal: number | undefined;
  },
): Promise<PassoSemIa | null> {



  if (input.fixedBody !== undefined) {
    const body = interpolateReturnOfPayload(input.fixedBody, input.voltaIndex, input.voltaTotal);

    const wordingsOfPayload = input.fixedVariacoes === undefined
      ? undefined
      : input.fixedVariacoes
          .map((wording) => interpolateReturnOfPayload(wording, input.voltaIndex, input.voltaTotal))
          .filter((wordingLocal, indexLocal, allLocal) => allLocal.indexOf(wordingLocal) === indexLocal);


    const variations = wordingsOfPayload !== undefined && wordingsOfPayload.length > 1 ? wordingsOfPayload : undefined;





    if (input.fixedMediaUrl !== undefined) {
      const url = input.fixedMediaUrl.trim();
      if (url.length === 0) return { tipo: 'texto', body, ...(variations ? { variacoes: variations } : {}) };
      const classified = classificarMidiaComLegenda(url);
      if (!classified.ok) return { tipo: 'recusado', motivo: classified.motivo };
      return {
        tipo: 'texto',
        body,
        midia: { url, type: classified.type, mime: classified.mime },
        ...(variations ? { variacoes: variations } : {}),
      };
    }
    return { tipo: 'texto', body, ...(variations ? { variacoes: variations } : {}) };
  }
  if (input.templateId === undefined) return null;
  const { rows } = await pool.query<{ body: string }>(
    `select body from message_templates where organization_id = $1 and id = $2 limit 1`,
    [tenantId, input.templateId],
  );
  const body = rows[0]?.body;
  if (body !== undefined && body.length > 0) {

    const contextLocal2 = await contextoDoContato(pool, tenantId, contactId);
    return { tipo: 'texto', body: interpolateReturnOfPayload(body, input.voltaIndex, input.voltaTotal, contextLocal2) };
  }




  const approved = await resolveModelApproved(pool, tenantId, channelSessionId, input.templateId, {
    contactId,
    variaveis: input.templateValues,
  });
  if (approved === null) {
    throw new Error('followup_turn without a message template — the step\'s template_id doesn\'t exist in this organization');
  }
  return approved;
}


async function resolveModelApproved(
  pool: pg.Pool,
  tenantId: string,
  channelSessionId: string,
  metaTemplateId: string,
  targetOfVariables: { contactId: string; variaveis: VariaveisDoModelo | undefined },
): Promise<PassoSemIa | null> {
  const { rows } = await pool.query<{ name: string; language: string }>(
    `select name, language from meta_templates where organization_id = $1 and id = $2 limit 1`,
    [tenantId, metaTemplateId],
  );
  const targetLocal = rows[0];
  if (targetLocal === undefined) return null;
  const row = await definicaoNaConexao<{ components: unknown; parameter_format: string; status: string }>(
    pool,
    ['components', 'parameter_format', 'status'],
    { organizationId: tenantId, name: targetLocal.name, language: targetLocal.language, channelSessionId },
  );
  if (row === null) {
    return { tipo: 'recusado', motivo: `The template "${targetLocal.name}" doesn't exist on this conversation's number.` };
  }
  if (!isStatusSendable(row.status)) {
    return {
      tipo: 'recusado',
      motivo: `The template "${targetLocal.name}" is ${row.status} on the platform — only an approved template can be sent.`,
    };
  }
  const meta = { name: targetLocal.name, language: targetLocal.language, parameterFormat: row.parameter_format };
  const contract = deriveTemplateContract({
    name: targetLocal.name,
    language: targetLocal.language,
    parameter_format: row.parameter_format,
    components: row.components as never,
  });
  let values: Record<string, string> = {};
  if (contract.slots.length > 0) {
    const data = await dataForVariables(pool, tenantId, targetOfVariables.contactId);
    const resolution = resolverVariaveisDoModelo(contract, targetOfVariables.variaveis, data);
    if (!resolution.ok) {
      return {
        tipo: 'recusado',
        motivo: `The template "${targetLocal.name}" can't go out: ${resolution.problemas.join('; ')}.`,
      };
    }
    values = resolution.values;
  }
  return {
    tipo: 'modelo_aprovado',
    body: renderTemplateBody(row.components, values, meta),
    modelo: { name: targetLocal.name, language: targetLocal.language, values },
  };
}


async function dataForVariables(
  pool: pg.Pool,
  tenantId: string,
  contactId: string,
): Promise<{ nomeDoContato: string | null; camposDoNegocio: Record<string, unknown> }> {
  const [contacts, deals] = await Promise.all([
    pool.query<{ name: string | null; display_name: string | null }>(
      `select name, display_name from contacts where organization_id = $1 and id = $2`,
      [tenantId, contactId],
    ),
    pool.query<{ custom_fields: Record<string, unknown> | null }>(
      `select custom_fields from crm_leads where organization_id = $1 and contact_id = $2
       order by updated_at desc limit 1`,
      [tenantId, contactId],
    ),
  ]);
  return {
    nomeDoContato: nomeDoContato(contacts.rows[0] ?? null),
    camposDoNegocio: deals.rows[0]?.custom_fields ?? {},
  };
}


async function windowClosed(pool: pg.Pool, target: ReentrySendTarget, agora: Date): Promise<boolean> {
  const { rows } = await pool.query<{ provider: string | null; last_inbound_at: Date | null }>(
    `select s.provider,
            (select c.last_inbound_at from conversations c
              where c.organization_id = s.organization_id and c.contact_id = $3
                and c.channel_session_id = s.id
              order by c.last_inbound_at desc nulls last
              limit 1) as last_inbound_at
       from channel_sessions s
      where s.organization_id = $1 and s.id = $2`,
    [target.tenantId, target.channelSessionId, target.leadId],
  );
  const rowLocal = rows[0];
  if (rowLocal === undefined) return false;
  const last = rowLocal.last_inbound_at === null ? null : new Date(rowLocal.last_inbound_at).toISOString();
  return estadoDaJanela(rowLocal.provider, last, agora).tipo === 'fechada';
}

/**
 * Envia `body` pela cadeia de guardrails, sem LLM. Distingue aceito, adiado e veto terminal.
 *
 * ─── Por que a camada semântica é PARÂMETRO, e não uma decisão só ───────────
 *
 * Esta função tem dois chamadores, e eles NÃO querem a mesma coisa:
 *
 *  - **texto do fluxo** (`action.mode=text`, `runFlowDrivenTurn`) — é do
 *    operador, e a classificação semântica de promessa exige LLM: ligá-la ali
 *    barrava o 1º outbound de captação de quem não tem BYOK. Passa `false`, e
 *    essa é a decisão original deste PR, mantida com a razão que ela já tinha.
 *
 *  - **re-entrada determinística por TEMPLATE** (`runDeterministicReentry`) —
 *    na `main` ela SEMPRE passou pela camada quando a organização a liga
 *    (`camadaLigada(camadasDaOrg.promessa_semantica, …)`), pelo motivo escrito
 *    lá: "a re-entrada determinística passa pela MESMA cadeia, então tem de
 *    honrar a MESMA preferência. Ler só no inbound deixaria a camada ligada num
 *    caminho e desligada no outro, para a mesma organização."
 *
 * Ao unificar os dois chamadores numa função só, a razão do primeiro passou a
 * valer para o segundo em silêncio — e a escolha que a organização faz na tela
 * virava dado gravado e ignorado pelo motor. `tests/unit/camada-lida-no-motor.test.ts`
 * existe exatamente para isso, e o cabeçalho dele conta que uma sabotagem desta
 * linha deixou 13 testes verdes.
 *
 * STOP / anti-ban / spinning / LGPD continuam na cadeia nos DOIS casos.
 */
async function sendFixedOutbound(
  deps: InboundTurnDeps,
  job: JobRow,
  pool: pg.Pool,
  ctx: { workerId: string },
  clock: () => Date,
  target: ReentrySendTarget,
  body: string,

  withLayerSemantic: boolean,
  /**
   * Presente = `body` é um modelo APROVADO do canal, já renderizado. A cadeia inteira
   * continua valendo (stop, LGPD, horário); só o gate da janela de 24 h o deixa
   * passar, que é o que um modelo aprovado é — como no `send_template` do agente.
   */
  modelo?: { name: string; language: string; values: Record<string, string> },

  mediaLocal?: MidiaComLegenda,

  variationsLocal?: readonly string[],
): Promise<EnvioFixoDesfecho> {
  const { tenantId, leadId, channelSessionId, conversationId } = target;
  const runLog = withFields(deps.log, { job_id: job.id, tenant_id: tenantId, lead_id: leadId });

  if (await isLeadInHandoff(pool, tenantId, leadId, { conversationId })) {
    // #3974 — A OPÇÃO POR FLUXO "enviar mesmo com a conversa atribuída".
    //
    // O dono da conversa (assumir/atribuir) grava `bot_silenced_until =
    // 'infinity'`, e era aqui que o passo de TEXTO do fluxo morria — mesmo com
    // `handoff_policy = 'allow'`, porque este veto lê o silêncio, não a política.
    // A opção vence SÓ a posse: `force_human`, `ai_opt_out`, contato interno,
    // contato bloqueado e as janelas continuam valendo (os três primeiros pelo
    // próprio `isLeadInHandoff` + `liberaEnvioComODono`, os demais na cadeia).
    // O veto da IA não é tocado aqui — este caminho só envia texto de operador.
    const released = await liberaEnvioComODono(pool, {
      organizationId: tenantId,
      contactId: leadId,
      enrollmentId:
        typeof job.payload.followup_enrollment_id === 'string'
          ? job.payload.followup_enrollment_id
          : null,
    });
    if (!released) {
      // Três causas no MESMO veto (#2353): handoff humano (`force_human`), a marca
      // permanente "sempre atendimento humano" (`ai_opt_out`) e a etiqueta de
      // contato interno. O texto nomeia as três — dizer só "opt-out" atribuía a
      // parada a um motivo que pode não ser o do contato.
      runLog.info(
        'envio fixo pulado — contato silenciado para o envio automático (handoff humano, opt-out de IA ou etiqueta de contato interno)',
        { kind: job.kind },
      );
      return { kind: "skipped" };
    }
    runLog.info('envio fixo liberado pela opção do fluxo — a conversa está com uma pessoa', {
      kind: job.kind,
    });
  }

  // SEM gate near-dup AQUI (#2996, item 2 — pedido da triagem após medir os
  // caminhos reais): follow-up de promessa NÃO passa por `sendFixedOutbound` —
  // ele roda por `runAgentTurn` e cai no `send_message`, cujo gate em memória do
  // turno (com a janela desde a última inbound) já cobre a re-resposta quase
  // idêntica. Quem passa por aqui é texto fixo escrito pelo OPERADOR no passo do
  // fluxo e o modelo da re-entrada: bloquear a 2ª/3ª bolha de um laço com
  // `{{volta}}` ou a re-resposta de re-entrada sem resposta do lead seria sumir
  // com o follow-up sem aviso. Se um dia aparecer um caso concreto em que a
  // trava aqui é necessária, ele vira decisão de produto — não regra implícita.

  const context = await getLeadContext(
    pool,
    deps.crmCfg,
    { tenantId, leadId, fuso: await fusoDaOrganizacao(pool, tenantId, runLog) },
    { historyLimit: deps.knobs.historyLimit, maxTokens: deps.knobs.maxContextTokens },
  );
  if (!context.ok) {
    throw new Error(`fixed follow-up sending failed in get_lead_context (${context.error.code})`);
  }
  const optedOutThisTurn = context.context.contact.is_blocked;

  const channel = (deps.channel ?? ((p: pg.Pool) => new WahaChannelAdapter(p, deps.crmCfg)))(pool);





  const layersFromOrg = withLayerSemantic ? await lerCamadasDaOrg(pool, tenantId) : null;
  const layerSemanticEnabled =
    layersFromOrg !== null &&
    camadaLigada(layersFromOrg.promessa_semantica, deps.knobs.promiseSemantic?.enabled === true);


  let corpo = body;
  if (variationsLocal !== undefined) {
    const knobsOfNumber = await loadSpinningKnobs(pool, tenantId, channelSessionId, runLog);
    const janela = await loadRecentCopies(pool, tenantId, channelSessionId, knobsOfNumber.windowSize);
    const selected = redacaoQuePassaNaJanela(variationsLocal, janela, knobsOfNumber);
    if (selected === null) {
      return deferByRepetition(pool, job, target, runLog, clock, 'mass_identical');
    }
    if (selected !== body) {
      runLog.info('redação do passo trocada pela janela de repetição', {
        redacoes: variationsLocal.length,
        janela: janela.length,
      });
      corpo = selected;
    }
  }

  const chain = await runBeforeSend({
    pool,
    log: runLog,
    tenantId,
    leadId,
    jobId: job.id,
    channelSessionId,
    body: corpo,
    optedOutThisTurn,
    crmDailyLimit: null,
    now: clock(),
    sleep: deps.sleep,
    lgpd: context.lgpd,
    ...(modelo !== undefined ? { isTemplate: true } : {}),
    ...(deps.knobs.disclosureMode !== undefined ? { disclosureMode: deps.knobs.disclosureMode } : {}),
    ...(layerSemanticEnabled
      ? {
          classifyPromiseSemantic: (candidate: string) =>
            classifyPromise(
              pool,
              deps.llmCfg,
              { tenantId, leadId, jobId: job.id },
              { candidate, ...(deps.knobs.promiseSemantic?.model !== undefined ? { model: deps.knobs.promiseSemantic.model } : {}) },
              { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log: runLog },
            ),
        }
      : {}),
    send: (finalBody) =>

      enviarComSaidaConfiguravel(
        {
          db: pool,
          organizationId: tenantId,

          conversationId: modelo === undefined ? conversationId : null,
          via: "followup",


          mensagem: { jobId: job.id, seq: 1 },
          avisar: (m, c) => runLog.warn(m, c),
        },
        finalBody,
        (finalBody) =>
          channel.send({
            tenantId, leadId, jobId: job.id, jobClaim: claimOfJob(job), seq: 1, conversationId, body: finalBody,
            ...(modelo !== undefined ? { template: modelo } : {}),

            ...(mediaLocal !== undefined ? { media: { url: mediaLocal.url, mime: mediaLocal.mime, type: mediaLocal.type } } : {}),
          }),
      ),
  });

  if (chain.status === 'vetoed') {
    if (chain.code === 'outside_window' && chain.nextAllowedAt !== undefined) {
      await rescheduleReentry(pool, {
        tenantId,
        leadId,
        jobId: job.id,
        at: chain.nextAllowedAt,
        payload: job.payload,
      });
      runLog.info('envio fixo re-agendado por janela anti-ban', {
        code: chain.code,
        next_run_at: chain.nextAllowedAt.toISOString(),
      });
      return { kind: "deferred", until: chain.nextAllowedAt, reason: chain.code };
    }

    if (chain.code === 'mass_identical') {
      return deferByRepetition(pool, job, target, runLog, clock, chain.code);
    }
    runLog.info('envio fixo vetado pela cadeia — não re-agendado', { code: chain.code });
    return { kind: "skipped" };
  }

  const outcome = chain.outcome;
  switch (outcome.kind) {
    case 'sent':
    case 'already_sent':
      runLog.info('envio fixo concluído', { kind: outcome.kind });
      return { kind: "sent" };
    case 'queued':
      throw new Error('fixed sending: message waiting for the channel — doesn\'t complete the step');
    case 'blocked':
      await applySendOutcome(pool, outcome, { jobId: job.id, workerId: ctx.workerId, tenantId, leadId, jobClaim:claimOfJob(job) }, {
        queuedRetryDelayMs: deps.knobs.queuedRetryDelayMs,
      });
      throw new JobSettledError('fixed sending vetoed by the sink (is_blocked) — job canceled for good');
    case 'failed':
      throw new Error('fixed sending: the CRM marked the sending as failed — run retried by the queue');
    case 'unavailable':
      throw new Error(`fixed sending: channel unavailable (${outcome.reason}) — run retried by the queue`);
  }
}


async function deferByRepetition(
  pool: pg.Pool,
  job: JobRow,
  target: ReentrySendTarget,
  runLog: ReturnType<typeof withFields>,
  clock: () => Date,
  reasonLocal: string,
): Promise<EnvioFixoDesfecho> {
  const enrollmentId = typeof job.payload.followup_enrollment_id === 'string' ? job.payload.followup_enrollment_id : null;
  const nodeId = typeof job.payload.node_id === 'string' ? job.payload.node_id : null;
  const deferrals =
    enrollmentId !== null && nodeId !== null
      ? await countDeferralsByRepetition(pool, target.tenantId, enrollmentId, nodeId)
      : 0;

  if (deferrals >= MAX_DEFERRALS_BY_REPETITION) {
    runLog.info('envio fixo vetado pela janela de repetição — o teto de adiamentos acabou, o passo encerra', {
      motivo: reasonLocal,
      adiamentos: deferrals,
    });
    return { kind: 'skipped' };
  }

  const until = new Date(clock().getTime() + WAIT_BY_REPETITION_MS);
  await rescheduleReentry(pool, {
    tenantId: target.tenantId,
    leadId: target.leadId,
    jobId: job.id,
    at: until,
    payload: job.payload,
  });
  runLog.info('envio fixo adiado pela janela de repetição — o passo continua devendo o envio', {
    motivo: reasonLocal,
    next_run_at: until.toISOString(),
    adiamento: deferrals + 1,
    teto: MAX_DEFERRALS_BY_REPETITION,
  });
  return { kind: 'deferred', until, reason: reasonLocal };
}


async function countDeferralsByRepetition(
  pool: pg.Pool,
  tenantId: string,
  enrollmentId: string,
  nodeId: string,
): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `select count(*)::int as n
       from followup_enrollment_events
      where organization_id = $1
        and enrollment_id = $2
        and node_id = $3
        and event_type = 'action_deferred'
        and payload->>'reason' = 'mass_identical'`,
    [tenantId, enrollmentId, nodeId],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Próxima abertura da janela de DISPARO do canal quando ela está fechada agora;
 * `null` quando o envio pode sair. É a mesma régua de `runAgentTurn` para a
 * retomada (`janelaDeEnvioAberta(agora, knobs, false)`), lida antes do turno
 * para que o adiamento volte ao enrollment (#3103).
 */
async function openingFromWindowOfTrigger(
  pool: pg.Pool,
  target: ReentrySendTarget,
  agora: Date,
  log: Parameters<typeof loadChannelKnobs>[3],
): Promise<Date | null> {
  const { knobs } = await loadChannelKnobs(pool, target.tenantId, target.channelSessionId, log);
  if (janelaDeEnvioAberta(agora, knobs, false)) return null;
  return proximaAberturaDaJanela(agora, knobs, false);
}

/**
 * Re-agenda a re-entrada para `at` (próxima janela válida) num cron_job 'at' one-shot
 * (F3-01), reusando o payload de origem (mantém mode='template'). IDEMPOTENTE por job
 * de origem: dois runs do MESMO job (retry pós-crash) criam UM só cron. staggerWindowMs
 * 0 de propósito — o jitter anti-ban já está embutido em `at` (nextAllowedAt do gate),
 * não é um número novo escondido.
 * ponytail: check-then-insert é seguro porque o followup_turn de um lead roda numa lane
 * serializada (F2-03) e o retry é sequencial; se um dia rodar concorrente por lead, vira
 * unique index parcial em (tenant_id, lead_id, payload->>'reschedule_of').
 */
async function rescheduleReentry(
  pool: pg.Pool,
  input: { tenantId: string; leadId: string; jobId: string; at: Date; payload: Record<string, unknown> },
): Promise<void> {
  const { rowCount } = await pool.query(
    `select 1 from cron_jobs
     where organization_id = $1 and contact_id = $2 and payload->>'reschedule_of' = $3`,
    [input.tenantId, input.leadId, input.jobId],
  );
  if (rowCount !== null && rowCount > 0) {
    return; // já re-agendado para este job (idempotência)
  }
  await scheduleCronJob(pool, input.tenantId, {
    leadId: input.leadId,
    spec: { kind: 'at', at: input.at },
    jobKind: 'followup_turn',
    payload: { ...input.payload, reschedule_of: input.jobId },
    staggerWindowMs: 0,
  });
}
