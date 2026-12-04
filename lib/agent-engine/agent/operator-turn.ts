import { setExecutionAgentOperation } from '@/lib/atendimento/fronteira-server';

import { z } from 'zod';
import type pg from 'pg';

import { withFields, type Logger } from '../obs/logger';
import type { JobRow } from '../queue/queue';
import type { InboundTurnDeps } from './inbound-turn';
import { checkpointDoJob } from './inbound-turn';
import { declaracaoDoTurnoSchema, promessasEmAberto, type DeclaracaoDoTurno } from './declaracao';
import { loadPublishedAgentConfigById } from './agent-config';
import { isLeadInHandoff } from './human-handoff';
import { resolveActiveLeadForContact, type LeadCandidate } from '@/lib/leads/active-lead';
import { fatosDaOrganizacao } from './fatos-da-organizacao';
import { falaDoMotor } from './idioma-do-turno';
import { renderAgora } from '@/lib/tempo/agora';
import { insertInboxItem } from '../db/repository';
import { buildMcpTurnTools } from '../edge/crm/mcp-tools';
import { runModelCall } from '../edge/llm/run-model-call';
import { avisarCapacidadesAusentes } from './inbound-turn';
import { maoDoOperador } from './entrega-de-capacidade';
import { criaRetornoDbPg } from '../../followup/retorno-pg';
import { emitAgentActivityForContact } from '../../leads/agent-activity';
import { copyDaPromessaSemDono } from '../../ai/agent-inbox-copy';
import { type Idioma } from '@/lib/i18n/idiomas';


/**
 * O que o runtime enfileira ao fim do turno do Conversador. Só PONTEIROS: org e
 * contato vêm da row do job (fonte confiável, regra dura nº 1), nunca daqui.
 */
export const operatorTurnPayloadSchema = z
  .object({
    conversation_id: z.string().uuid(),

    origin_job_id: z.string().uuid(),
    agent_id: z.string().uuid().nullable().default(null),
  })
  .passthrough();


export const SYSTEM_DO_OPERADOR =
  'You are the system operator. Your job is to make the CRM reflect what happened in the conversation that just took place — move the lead, record, open whatever needs to be opened.\n\nYOU DON\'T TALK TO THE CUSTOMER. You have no way to send a message, and shouldn\'t try: someone else does the talking. If something requires talking to the person, record it and move on.\n\nNOTE: whoever had the conversation only TALKS — they don\'t save anything in the CRM on their own. If their promise was worded as already done ("I recorded it with So-and-so", "it\'s already with the team", "it\'s been agreed"), that\'s what they SAID to the customer, not proof that anything was recorded. The past tense in the sentence isn\'t evidence of action — treat the promise as pending until you confirm or record it yourself (move the lead, open a note, whatever makes sense with the tools you have).\n\nUse only what the conversation supports. Don\'t make up progress, don\'t record what nobody said. If there\'s nothing to do, do nothing — a turn without action is a valid answer.';


export function systemDoOperador(idioma: Idioma = 'en'): string {
  return falaDoMotor(SYSTEM_DO_OPERADOR, idioma);
}


export function renderBriefingDoOperador(
  declaration: DeclaracaoDoTurno | null,
  promises: ReturnType<typeof promessasEmAberto>,
  nowBlock = '',
  ids?: { leadId: string | null; contactId: string; conversationId: string },
): string {

  // zerados (`00000000-…`) em `crm_get_lead`/`crm_get_conversation_history` a …
  const idsRows =
    ids === undefined
      ? []
      : [
          '',
          `Identificadores deste atendimento: lead_id=${ids.leadId ?? '(no card)'} · contact_id=${ids.contactId} · conversation_id=${ids.conversationId}.`,
          `When using lead tools, use the \`lead_id\` above (the pipeline card) — never make up a UUID. ${(ids.leadId === null ? 'There\'s no card for this contact: don\'t call lead tools.' : '')}`,
        ];
  const withNow = (rowsLocal: string[]): string =>
    (nowBlock === '' ? rowsLocal : [nowBlock, '', ...rowsLocal]).concat(idsRows).join('\n');
  if (declaration === null) {

    return withNow([
      'The previous turn did NOT leave a statement of what happened (incomplete closing).',
      'Check the lead\'s state and record what\'s clearly pending.',
      'When in doubt, do nothing.',
    ]);
  }
  const rowsLocal2 = ['This is what happened in the conversation that just ended:'];
  if (declaration.intencoes.length > 0) {
    rowsLocal2.push('', 'What the person wants:');
    for (const i of declaration.intencoes)
      rowsLocal2.push(`- ${i.o_que} (in the conversation: "${i.evidencia}")`);
  }
  if (promises.length > 0) {
    rowsLocal2.push('', 'What was promised to them (it needs to exist in the system):');
    for (const p of promises) {
      rowsLocal2.push(`- ${p.o_que}${p.prazo === null ? '' : ` — até ${p.prazo}`}`);
    }
  }
  rowsLocal2.push('', 'Make the system reflect this. Don\'t repeat what\'s already recorded.');
  return withNow(rowsLocal2);
}


export async function cardDoFunil(
  pool: Pick<pg.Pool, 'query'>,
  tenantId: string,
  contactId: string,
  log: Pick<Logger, 'warn'>,
): Promise<string | null> {
  try {
    const { rows } = await pool.query<LeadCandidate>(
      `select l.id, l.organization_id, l.pipeline_id, l.status,
              l.last_activity_at, l.created_at
         from crm_leads l
        where l.organization_id = $1 and l.contact_id = $2`,
      [tenantId, contactId],
    );
    const target = resolveActiveLeadForContact(rows);
    return target.routed ? target.leadId : null;
  } catch (err) {
    log.warn('card do funil não resolvido — o briefing do operador segue sem lead_id', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return null;
  }
}


export type DesfechoDoOperador =
  | { tipo: 'nada_a_fazer'; porque: 'declaracao_vazia' }
  | { tipo: 'pulado'; porque: 'papel_desligado' | 'sem_agente' | 'handoff_humano' }
  | { tipo: 'agiu'; ferramentas: number };


export function nomesDasFerramentasChamadas(
  output: {
    result: { steps: ReadonlyArray<{ toolCalls?: ReadonlyArray<{ toolName?: string }> }> };
  } | null,
): string[] {
  if (output === null) return [];
  return output.result.steps.flatMap((s) =>
    (s.toolCalls ?? []).map((c) => String(c.toolName ?? 'desconhecida')),
  );
}


export type DonoDaPromessa =
  | { assumida: true; por: 'ferramenta_do_operador' | 'retorno_agendado' | 'caso_aberto' }
  | {
      assumida: false;
      porque: 'operador_sem_ferramentas' | 'operador_nao_agiu' | 'operador_nao_rodou';
    };


export function apuraDonoDaPromessa(input: {
  ferramentasChamadas: readonly string[];
  temRetornoVivo: boolean;

  temCasoAberto?: boolean;
  operadorRodou: boolean;
  operadorTemFerramentas: boolean;
}): DonoDaPromessa {
  if (input.ferramentasChamadas.length > 0)
    return { assumida: true, por: 'ferramenta_do_operador' };
  if (input.temRetornoVivo) return { assumida: true, por: 'retorno_agendado' };
  if (input.temCasoAberto) return { assumida: true, por: 'caso_aberto' };
  if (!input.operadorRodou) return { assumida: false, porque: 'operador_nao_rodou' };
  if (!input.operadorTemFerramentas) return { assumida: false, porque: 'operador_sem_ferramentas' };
  return { assumida: false, porque: 'operador_nao_agiu' };
}


export async function lerDeclaracaoDoTurno(
  db: pg.Pool,
  tenantId: string,
  leadId: string,

  originJobId: string,
): Promise<{ declaracao: DeclaracaoDoTurno | null; houveCheckpoint: boolean }> {
  const checkpoint = await checkpointDoJob(db, tenantId, leadId, originJobId);
  if (checkpoint === null) return { declaracao: null, houveCheckpoint: false };
  if (checkpoint.declaracao === null) return { declaracao: null, houveCheckpoint: true };

  // O jsonb do banco não é confiável por vir do banco: foi escrito por um modelo.
  const parsed = declaracaoDoTurnoSchema.safeParse(checkpoint.declaracao);
  return { declaracao: parsed.success ? parsed.data : null, houveCheckpoint: true };
}


export function decidirSeRoda(input: {
  papelLigado: boolean;
  declaracao: DeclaracaoDoTurno | null;
}):

  | { roda: true }
  | { roda: false; desfecho: Extract<DesfechoDoOperador, { tipo: 'nada_a_fazer' | 'pulado' }> } {
  if (!input.papelLigado) {
    return { roda: false, desfecho: { tipo: 'pulado', porque: 'papel_desligado' } };
  }


  if (input.declaracao !== null && input.declaracao.nada_a_declarar) {
    return { roda: false, desfecho: { tipo: 'nada_a_fazer', porque: 'declaracao_vazia' } };
  }
  return { roda: true };
}

export function createOperatorTurnHandler(deps: InboundTurnDeps) {
  return async function handleOperatorTurn(
    job: JobRow,
    pool: pg.Pool,
    ctx: { workerId: string },
  ): Promise<void> {
    const tenantId = job.organization_id;
    const leadId = job.contact_id;
    if (leadId === null) {
      throw new Error('operator_turn without contact_id — the queue\'s CHECK should prevent it');
    }
    const payload = operatorTurnPayloadSchema.parse(job.payload);
    const log = withFields(deps.log, {
      job_id: job.id,
      tenant_id: tenantId,
      lead_id: leadId,
      origin_job_id: payload.origin_job_id,
    });



    if (
      await isLeadInHandoff(pool, tenantId, leadId, { conversationId: payload.conversation_id })
    ) {


      await registrarDesfecho(
        pool,
        {
          tenantId,
          leadId,
          jobId: job.id,
          originJobId: payload.origin_job_id,
          conversationId: payload.conversation_id,
          agentId: payload.agent_id,
          desfecho: { tipo: 'pulado', porque: 'handoff_humano' },
          promessasDeclaradas: 0,
          dono: null,
          ferramentasChamadas: [],
          houveCheckpoint: null,
        },
        log,
      );
      return;
    }


    const { declaracao: declarationLocal, houveCheckpoint: hadCheckpoint } = await lerDeclaracaoDoTurno(
      pool,
      tenantId,
      leadId,
      payload.origin_job_id,
    );
    const promisesLocal = promessasEmAberto(declarationLocal);

    const agentConfig =
      payload.agent_id === null
        ? null
        : await loadPublishedAgentConfigById(pool, tenantId, payload.agent_id);
    if (agentConfig === null) {


      await registrarDesfecho(
        pool,
        {
          tenantId,
          leadId,
          jobId: job.id,
          originJobId: payload.origin_job_id,
          conversationId: payload.conversation_id,
          agentId: payload.agent_id,
          desfecho: { tipo: 'pulado', porque: 'sem_agente' },
          promessasDeclaradas: promisesLocal.length,
          dono: await apurarComRetorno(pool, tenantId, leadId, promisesLocal.length, {
            ferramentasChamadas: [],
            operadorRodou: false,
            operadorTemFerramentas: false,
            conversationId: payload.conversation_id,
          }),
          ferramentasChamadas: [],
          houveCheckpoint: hadCheckpoint,
        },
        log,
      );
      return;
    }



    if (agentConfig.pausedAt) return;
    if (agentConfig.operationRevision)
      setExecutionAgentOperation({
        organizationId: tenantId,
        agentId: agentConfig.agentId,
        versionId: agentConfig.versionId,
        revision: agentConfig.operationRevision,
      });
    const decision = decidirSeRoda({ papelLigado: agentConfig.operatorEnabled, declaracao: declarationLocal });

    if (!decision.roda) {


      await registrarDesfecho(
        pool,
        {
          tenantId,
          leadId,
          jobId: job.id,
          originJobId: payload.origin_job_id,
          conversationId: payload.conversation_id,
          agentId: payload.agent_id,
          desfecho: decision.desfecho,
          promessasDeclaradas: promisesLocal.length,
          dono: await apurarComRetorno(pool, tenantId, leadId, promisesLocal.length, {
            ferramentasChamadas: [],
            operadorRodou: false,
            operadorTemFerramentas: agentConfig.operatorToolIds.length > 0,
            conversationId: payload.conversation_id,
          }),
          ferramentasChamadas: [],
          houveCheckpoint: hadCheckpoint,
        },
        log,
      );
      return;
    }

    // A MÃO do papel: só as ferramentas DELE (`operator_tool_ids`), nunca as do
    // Conversador.
    let mcp: Awaited<ReturnType<typeof buildMcpTurnTools>> = null;
    const mao = maoDoOperador(agentConfig);
    if (mao.toolIds.length > 0) {
      try {
        mcp = await buildMcpTurnTools(
          deps.crmCfg,
          {
            organizationId: tenantId,
            jobId: job.id,
            contactId: leadId,
            conversationId: payload.conversation_id,
          },

          // `operatorToolIds`.
          mao,
          log,


          { readOnly: false, remotasSoLeitura: mao.operationMode === 'assisted' },
        );
      } catch (err) {


        const detail = (err instanceof Error ? err.message : String(err)).slice(0, 200);
        log.error('capacidades do operador não montadas — o papel segue sem elas', {
          error: detail,
        });
        await avisarCapacidadesAusentes(pool, tenantId, payload.conversation_id, detail, log);
      }
    }

    log.info('operador rodou', {
      promessas: promisesLocal.length,
      intencoes: declarationLocal?.intencoes.length ?? 0,
      declaracao_ausente: declarationLocal === null,
      houve_checkpoint: hadCheckpoint,
      model: agentConfig.operatorModel ?? agentConfig.model,
      tools: mcp?.toolIds ?? [],
    });



    const leadCardId = mcp === null ? null : await cardDoFunil(pool, tenantId, leadId, log);



    const { fuso: timeZoneOfOperator, idioma: languageOfOperator } = await fatosDaOrganizacao(pool, tenantId, log);

    let outputLocal: Awaited<ReturnType<typeof runModelCall>> | null = null;
    try {
      if (mcp !== null) {
        outputLocal = await runModelCall(
          pool,
          deps.llmCfg,
          {
            tenantId,
            leadId,
            jobId: job.id,


            purpose: 'operator_turn',
            system: systemDoOperador(languageOfOperator),
            messages: [
              {
                role: 'user',
                content: renderBriefingDoOperador(
                  declarationLocal,
                  promisesLocal,
                  renderAgora(deps.clock?.() ?? new Date(), timeZoneOfOperator),
                  { leadId: leadCardId, contactId: leadId, conversationId: payload.conversation_id },
                ),
              },
            ],
            tools: mcp.tools,
            maxSteps: agentConfig.maxSteps,

            // #151 (`aux-model-args.ts`).
            model: agentConfig.operatorModel ?? agentConfig.model,
            llmOverride: {
              provider: agentConfig.provider,
              credentialId: agentConfig.credentialId,
            },
          },
          { ...(deps.registry !== undefined ? { registry: deps.registry } : {}), log },
        );
      }
    } finally {
      await mcp?.cleanup();
    }

    const toolsCalls = nomesDasFerramentasChamadas(outputLocal);
    await registrarDesfecho(
      pool,
      {
        tenantId,
        leadId,
        jobId: job.id,
        originJobId: payload.origin_job_id,
        conversationId: payload.conversation_id,
        agentId: payload.agent_id,
        desfecho: { tipo: 'agiu', ferramentas: toolsCalls.length },
        promessasDeclaradas: promisesLocal.length,
        dono: await apurarComRetorno(pool, tenantId, leadId, promisesLocal.length, {
          ferramentasChamadas: toolsCalls,
          operadorRodou: true,
          operadorTemFerramentas: agentConfig.operatorToolIds.length > 0,
          conversationId: payload.conversation_id,
        }),
        ferramentasChamadas: toolsCalls,
        houveCheckpoint: hadCheckpoint,
      },
      log,
    );
    void ctx;
  };
}



export async function apurarComRetorno(
  pool: pg.Pool,
  tenantId: string,
  leadId: string,
  promisesDeclared: number,
  inputLocal: {
    ferramentasChamadas: readonly string[];
    operadorRodou: boolean;
    operadorTemFerramentas: boolean;

    conversationId: string;
  },

  searchReturn: (t: string, l: string) => Promise<unknown> = (t, l) =>
    criaRetornoDbPg(pool).buscaRetornoVivo(t, l),

  searchCase: (t: string, c: string) => Promise<boolean> = (t, c) => hasCaseOpenPg(pool, t, c),
): Promise<DonoDaPromessa | null> {
  if (promisesDeclared === 0) return null;
  const { conversationId, ...rest } = inputLocal;
  const returnValue = await searchReturn(tenantId, leadId);

  const hasCaseOpen = returnValue === null ? await searchCase(tenantId, conversationId) : false;
  return apuraDonoDaPromessa({ ...rest, temRetornoVivo: returnValue !== null, temCasoAberto: hasCaseOpen });
}


async function languageFromOrganization(pool: pg.Pool, tenantId: string): Promise<Idioma> {
  try {
    return (await fatosDaOrganizacao(pool, tenantId)).idioma;
  } catch {
    return 'en';
  }
}


async function hasCaseOpenPg(pool: pg.Pool, tenantId: string, conversationId: string): Promise<boolean> {
  try {
    const { rowCount } = await pool.query(
      `select 1 from agent_cases
        where organization_id = $1 and conversation_id = $2
          and status in ('awaiting_human', 'escalated')
        limit 1`,
      [tenantId, conversationId],
    );
    return (rowCount ?? 0) > 0;
  } catch {
    return false;
  }
}


export async function registrarDesfecho(
  pool: pg.Pool,
  inputLocal2: {
    tenantId: string;
    leadId: string;
    jobId: string;
    originJobId: string;
    conversationId: string;
    agentId: string | null;
    desfecho: DesfechoDoOperador;
    promessasDeclaradas: number;
    dono: DonoDaPromessa | null;
    ferramentasChamadas: readonly string[];
    houveCheckpoint: boolean | null;
  },
  log: {
    info: (msg: string, fields?: Record<string, unknown>) => void;
    warn: (msg: string, fields?: Record<string, unknown>) => void;
  },
): Promise<void> {
  const { desfecho: outcome, dono: owner } = inputLocal2;
  const withoutOwner = owner !== null && !owner.assumida;

  log.info('operador — desfecho do turno', {
    desfecho: outcome.tipo,
    porque: 'porque' in outcome ? outcome.porque : null,
    promessas: inputLocal2.promessasDeclaradas,
    promessa_assumida_por: owner?.assumida === true ? owner.por : null,
    promessa_sem_dono_porque: withoutOwner && owner !== null && !owner.assumida ? owner.porque : null,
    ferramentas: inputLocal2.ferramentasChamadas,
  });

  try {
    await pool.query(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, status, payload)
       values ($1, 'agent.operator_turn', 'contact', $2, 'done', $3::jsonb)`,
      [
        inputLocal2.tenantId,
        inputLocal2.leadId,


        JSON.stringify({
          desfecho: outcome.tipo,
          porque: 'porque' in outcome ? outcome.porque : null,


          agent_id: inputLocal2.agentId,
          ferramentas_chamadas: inputLocal2.ferramentasChamadas,
          promessas_declaradas: inputLocal2.promessasDeclaradas,
          promessa_assumida_por: owner?.assumida === true ? owner.por : null,
          promessa_sem_dono_porque: owner !== null && !owner.assumida ? owner.porque : null,
          houve_checkpoint: inputLocal2.houveCheckpoint,
          origin_job_id: inputLocal2.originJobId,
        }),
      ],
    );
  } catch (err) {
    log.warn('desfecho do operador não foi registrado', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }

  if (!withoutOwner || owner === null || owner.assumida) return;

  const text = copyDaPromessaSemDono(
    inputLocal2.promessasDeclaradas,
    owner.porque,
    await languageFromOrganization(pool, inputLocal2.tenantId),
  );

  try {
    await emitAgentActivityForContact({
      pool,
      organizationId: inputLocal2.tenantId,
      contactId: inputLocal2.leadId,
      type: 'promise_unowned',
      sourceModule: 'agent-operador',
      sourceId: inputLocal2.jobId,
      ...(inputLocal2.agentId !== null ? { agentId: inputLocal2.agentId } : {}),
      reason: text.title,
      payload: { promessas: inputLocal2.promessasDeclaradas, porque: owner.porque },
    });
  } catch (err) {
    log.warn('linha de promessa sem responsável não foi emitida', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }

  if ('porque' in outcome && outcome.porque === 'handoff_humano') return;

  try {
    await insertInboxItem(
      pool,
      inputLocal2.tenantId,
      {
        kind: 'promise_unfulfilled',
        severity: 'warn',
        title: text.title,
        body: text.body,
        refKind: 'conversation',
        refId: inputLocal2.conversationId,
      },


      'kind_e_ref',
    );
  } catch (err) {
    log.warn('aviso de promessa sem responsável não foi gravado', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }
}
