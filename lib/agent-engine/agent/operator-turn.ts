import { setExecutionAgentOperation } from '@/lib/atendimento/fronteira-server';
/** Handler do job `operator_turn` — o papel OPERADOR (spec 16 §3.2). */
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
    /** job do turno do Conversador que originou este — correlação no trace. */
    origin_job_id: z.string().uuid(),
    agent_id: z.string().uuid().nullable().default(null),
  })
  .passthrough();

/**
 * O system do papel. Fala de OPERAÇÃO com todas as letras — e pode, porque este
 * texto nunca alcança um cliente: este papel não tem canal.
 */
export const SYSTEM_DO_OPERADOR =
  'You are the system operator. Your job is to make the CRM reflect what happened in the conversation that just took place — move the lead, record, open whatever needs to be opened.\n\nYOU DON\'T TALK TO THE CUSTOMER. You have no way to send a message, and shouldn\'t try: someone else does the talking. If something requires talking to the person, record it and move on.\n\nNOTE: whoever had the conversation only TALKS — they don\'t save anything in the CRM on their own. If their promise was worded as already done ("I recorded it with So-and-so", "it\'s already with the team", "it\'s been agreed"), that\'s what they SAID to the customer, not proof that anything was recorded. The past tense in the sentence isn\'t evidence of action — treat the promise as pending until you confirm or record it yourself (move the lead, open a note, whatever makes sense with the tools you have).\n\nUse only what the conversation supports. Don\'t make up progress, don\'t record what nobody said. If there\'s nothing to do, do nothing — a turn without action is a valid answer.';

/** O system do papel no idioma da organização (#4260, item 1). */
export function systemDoOperador(idioma: Idioma = 'en'): string {
  return falaDoMotor(SYSTEM_DO_OPERADOR, idioma);
}

/** O briefing do turno: o que o Conversador declarou, em linguagem de negócio. */
export function renderBriefingDoOperador(
  declaracao: DeclaracaoDoTurno | null,
  promessas: ReturnType<typeof promessasEmAberto>,
  agoraBlock = '',
  ids?: { leadId: string | null; contactId: string; conversationId: string },
): string {
  // Identificadores REAIS do atendimento. Sem eles o modelo inventava UUIDs
  // zerados (`00000000-…`) em `crm_get_lead`/`crm_get_conversation_history` a …
  const idsLinhas =
    ids === undefined
      ? []
      : [
          '',
          `Identificadores deste atendimento: lead_id=${ids.leadId ?? '(no card)'} · contact_id=${ids.contactId} · conversation_id=${ids.conversationId}.`,
          `When using lead tools, use the \`lead_id\` above (the pipeline card) — never make up a UUID. ${(ids.leadId === null ? 'There\'s no card for this contact: don\'t call lead tools.' : '')}`,
        ];
  const comAgora = (linhas: string[]): string =>
    (agoraBlock === '' ? linhas : [agoraBlock, '', ...linhas]).concat(idsLinhas).join('\n');
  if (declaracao === null) {
    // Ausente ≠ vazia, de novo — e aqui a diferença vira instrução.
    return comAgora([
      'The previous turn did NOT leave a statement of what happened (incomplete closing).',
      'Check the lead\'s state and record what\'s clearly pending.',
      'When in doubt, do nothing.',
    ]);
  }
  const linhas = ['This is what happened in the conversation that just ended:'];
  if (declaracao.intencoes.length > 0) {
    linhas.push('', 'What the person wants:');
    for (const i of declaracao.intencoes)
      linhas.push(`- ${i.o_que} (in the conversation: "${i.evidencia}")`);
  }
  if (promessas.length > 0) {
    linhas.push('', 'What was promised to them (it needs to exist in the system):');
    for (const p of promessas) {
      linhas.push(`- ${p.o_que}${p.prazo === null ? '' : ` — até ${p.prazo}`}`);
    }
  }
  linhas.push('', 'Make the system reflect this. Don\'t repeat what\'s already recorded.');
  return comAgora(linhas);
}

/**
 * O CARD do funil (`crm_leads.id`) do contato — que NÃO é o `contact_id`. As
 * ferramentas de lead do Operador operam sobre o card;
 */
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
    const alvo = resolveActiveLeadForContact(rows);
    return alvo.routed ? alvo.leadId : null;
  } catch (err) {
    log.warn('card do funil não resolvido — o briefing do operador segue sem lead_id', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
    return null;
  }
}

/** O que o Operador decidiu neste turno — vai a `event_log` e, quando muda o que
 *  alguém faria a seguir, à timeline do lead. */
export type DesfechoDoOperador =
  | { tipo: 'nada_a_fazer'; porque: 'declaracao_vazia' }
  | { tipo: 'pulado'; porque: 'papel_desligado' | 'sem_agente' | 'handoff_humano' }
  | { tipo: 'agiu'; ferramentas: number };

/**
 * Os NOMES das ferramentas que o turno chamou. Só os nomes: argumento carrega o
 * que o cliente disse, e isso não entra em registro nenhum.
 */
export function nomesDasFerramentasChamadas(
  saida: {
    result: { steps: ReadonlyArray<{ toolCalls?: ReadonlyArray<{ toolName?: string }> }> };
  } | null,
): string[] {
  if (saida === null) return [];
  return saida.result.steps.flatMap((s) =>
    (s.toolCalls ?? []).map((c) => String(c.toolName ?? 'desconhecida')),
  );
}

/** Quem ficou responsável pela promessa que o Conversador declarou. */
export type DonoDaPromessa =
  | { assumida: true; por: 'ferramenta_do_operador' | 'retorno_agendado' | 'caso_aberto' }
  | {
      assumida: false;
      porque: 'operador_sem_ferramentas' | 'operador_nao_agiu' | 'operador_nao_rodou';
    };

/**
 * A APURAÇÃO — pura, testável sem banco, sem modelo e sem fila, como
 * `decidirSeRoda`.
 */
export function apuraDonoDaPromessa(input: {
  ferramentasChamadas: readonly string[];
  temRetornoVivo: boolean;
  /** Há caso da conversa esperando uma pessoa (`agent_cases`). */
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

/** Lê a declaração do último checkpoint do lead. */
export async function lerDeclaracaoDoTurno(
  db: pg.Pool,
  tenantId: string,
  leadId: string,
  /** O job do turno do Conversador que originou este. OBRIGATÓRIO de propósito: */
  originJobId: string,
): Promise<{ declaracao: DeclaracaoDoTurno | null; houveCheckpoint: boolean }> {
  const checkpoint = await checkpointDoJob(db, tenantId, leadId, originJobId);
  if (checkpoint === null) return { declaracao: null, houveCheckpoint: false };
  if (checkpoint.declaracao === null) return { declaracao: null, houveCheckpoint: true };
  // O jsonb do banco não é confiável por vir do banco: foi escrito por um modelo.
  const parsed = declaracaoDoTurnoSchema.safeParse(checkpoint.declaracao);
  return { declaracao: parsed.success ? parsed.data : null, houveCheckpoint: true };
}

/**
 * A decisão de RODAR OU NÃO, isolada em função pura para ser testável sem banco,
 * sem modelo e sem fila. É a regra que decide se a chave do self-hoster é gasta.
 */
export function decidirSeRoda(input: {
  papelLigado: boolean;
  declaracao: DeclaracaoDoTurno | null;
}):
  // A união é DISCRIMINADA na origem em vez de `desfecho?: DesfechoDoOperador`:
  | { roda: true }
  | { roda: false; desfecho: Extract<DesfechoDoOperador, { tipo: 'nada_a_fazer' | 'pulado' }> } {
  if (!input.papelLigado) {
    return { roda: false, desfecho: { tipo: 'pulado', porque: 'papel_desligado' } };
  }
  // Declarou explicitamente que não havia nada: quem avaliou estava lá, com o
  // contexto inteiro. Repetir a avaliação com menos contexto é gastar por nada.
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

    // Um humano assumiu ENTRE o turno do Conversador e este job. O Operador é
    // enfileirado no fim daquele turno e roda depois — inclusive depois de um …
    if (
      await isLeadInHandoff(pool, tenantId, leadId, { conversationId: payload.conversation_id })
    ) {
      // Único caminho que sai SEM apurar promessa, e é deliberado: quem assumiu
      // está com a conversa aberta na frente.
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

    // A DECLARAÇÃO É LIDA ANTES DA CONFIG, e a ordem é o conserto.
    const { declaracao, houveCheckpoint } = await lerDeclaracaoDoTurno(
      pool,
      tenantId,
      leadId,
      payload.origin_job_id,
    );
    const promessas = promessasEmAberto(declaracao);

    const agentConfig =
      payload.agent_id === null
        ? null
        : await loadPublishedAgentConfigById(pool, tenantId, payload.agent_id);
    if (agentConfig === null) {
      // Sem agente publicado não há config de papel para ler. Não é erro: é o
      // turno que rodou no genérico. Mas a promessa continua tendo de ter dono.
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
          promessasDeclaradas: promessas.length,
          dono: await apurarComRetorno(pool, tenantId, leadId, promessas.length, {
            ferramentasChamadas: [],
            operadorRodou: false,
            operadorTemFerramentas: false,
            conversationId: payload.conversation_id,
          }),
          ferramentasChamadas: [],
          houveCheckpoint,
        },
        log,
      );
      return;
    }

    // Modo assistido NÃO barra o Operador; só a pausa barra. O que o assistido
    // garante é na MÃO:
    if (agentConfig.pausedAt) return;
    if (agentConfig.operationRevision)
      setExecutionAgentOperation({
        organizationId: tenantId,
        agentId: agentConfig.agentId,
        versionId: agentConfig.versionId,
        revision: agentConfig.operationRevision,
      });
    const decisao = decidirSeRoda({ papelLigado: agentConfig.operatorEnabled, declaracao });

    if (!decisao.roda) {
      // "Nada a fazer" é DECISÃO REGISTRADA, não silêncio (invariante 4 do
      // sistema vivo).
      await registrarDesfecho(
        pool,
        {
          tenantId,
          leadId,
          jobId: job.id,
          originJobId: payload.origin_job_id,
          conversationId: payload.conversation_id,
          agentId: payload.agent_id,
          desfecho: decisao.desfecho,
          promessasDeclaradas: promessas.length,
          dono: await apurarComRetorno(pool, tenantId, leadId, promessas.length, {
            ferramentasChamadas: [],
            operadorRodou: false,
            operadorTemFerramentas: agentConfig.operatorToolIds.length > 0,
            conversationId: payload.conversation_id,
          }),
          ferramentasChamadas: [],
          houveCheckpoint,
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
          // A ponte lê `toolIds`; o papel guarda a lista dele em
          // `operatorToolIds`.
          mao,
          log,
          // No assistido, remota só entra se MONTOU como leitura: a marca no id
          // sozinha não basta para dizer que nada sai.
          { readOnly: false, remotasSoLeitura: mao.operationMode === 'assisted' },
        );
      } catch (err) {
        // Mesma doutrina do turno do Conversador: capacidade que não montou não
        // derruba o job, mas também não morre no log de um contêiner que …
        const detalhe = (err instanceof Error ? err.message : String(err)).slice(0, 200);
        log.error('capacidades do operador não montadas — o papel segue sem elas', {
          error: detalhe,
        });
        await avisarCapacidadesAusentes(pool, tenantId, payload.conversation_id, detalhe, log);
      }
    }

    log.info('operador rodou', {
      promessas: promessas.length,
      intencoes: declaracao?.intencoes.length ?? 0,
      declaracao_ausente: declaracao === null,
      houve_checkpoint: houveCheckpoint,
      model: agentConfig.operatorModel ?? agentConfig.model,
      tools: mcp?.toolIds ?? [],
    });

    // O RETORNO É CAPTURADO. Descartá-lo era a raiz de dois defeitos ao mesmo
    // tempo:
    const leadCardId = mcp === null ? null : await cardDoFunil(pool, tenantId, leadId, log);

    // Fuso e idioma da organização numa leitura só (#4260, item 1): o system e o
    // briefing do papel saem na língua do atendimento, sem consulta nova.
    const { fuso: fusoDoOperador, idioma: idiomaDoOperador } = await fatosDaOrganizacao(pool, tenantId, log);

    let saida: Awaited<ReturnType<typeof runModelCall>> | null = null;
    try {
      if (mcp !== null) {
        saida = await runModelCall(
          pool,
          deps.llmCfg,
          {
            tenantId,
            leadId,
            jobId: job.id,
            // Atribuição de custo própria: sem isto o gasto do Operador entraria
            // como se fosse conversa, e "quanto custa ligar o papel?" — a …
            purpose: 'operator_turn',
            system: systemDoOperador(idiomaDoOperador),
            messages: [
              {
                role: 'user',
                content: renderBriefingDoOperador(
                  declaracao,
                  promessas,
                  renderAgora(deps.clock?.() ?? new Date(), fusoDoOperador),
                  { leadId: leadCardId, contactId: leadId, conversationId: payload.conversation_id },
                ),
              },
            ],
            tools: mcp.tools,
            maxSteps: agentConfig.maxSteps,
            // O modelo E o provider/credencial, sempre juntos — a regra do PR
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

    const ferramentasChamadas = nomesDasFerramentasChamadas(saida);
    await registrarDesfecho(
      pool,
      {
        tenantId,
        leadId,
        jobId: job.id,
        originJobId: payload.origin_job_id,
        conversationId: payload.conversation_id,
        agentId: payload.agent_id,
        desfecho: { tipo: 'agiu', ferramentas: ferramentasChamadas.length },
        promessasDeclaradas: promessas.length,
        dono: await apurarComRetorno(pool, tenantId, leadId, promessas.length, {
          ferramentasChamadas,
          operadorRodou: true,
          operadorTemFerramentas: agentConfig.operatorToolIds.length > 0,
          conversationId: payload.conversation_id,
        }),
        ferramentasChamadas,
        houveCheckpoint,
      },
      log,
    );
    void ctx;
  };
}

/** A apuração, com a consulta de retorno vivo feita só quando ela decide algo. */
/**
 * EXPORTADA so para o teste alcancar a FIACAO. A regra (`apuraDonoDaPromessa`)
 * ja tinha rede;
 */
export async function apurarComRetorno(
  pool: pg.Pool,
  tenantId: string,
  leadId: string,
  promessasDeclaradas: number,
  entrada: {
    ferramentasChamadas: readonly string[];
    operadorRodou: boolean;
    operadorTemFerramentas: boolean;
    /** A conversa do turno — é por ela que o caso aberto se acha. */
    conversationId: string;
  },
  /**
   * Costura só para o teste alcançar o FIO. Produção nunca passa este argumento.
   * Mock de módulo não serve aqui:
   */
  buscaRetorno: (t: string, l: string) => Promise<unknown> = (t, l) =>
    criaRetornoDbPg(pool).buscaRetornoVivo(t, l),
  /** Mesma costura, para o caso aberto. */
  buscaCaso: (t: string, c: string) => Promise<boolean> = (t, c) => temCasoAbertoPg(pool, t, c),
): Promise<DonoDaPromessa | null> {
  if (promessasDeclaradas === 0) return null;
  const { conversationId, ...resto } = entrada;
  const retorno = await buscaRetorno(tenantId, leadId);
  // Só pergunta pelo caso quando ele decide algo: com retorno vivo, já há dono.
  const temCasoAberto = retorno === null ? await buscaCaso(tenantId, conversationId) : false;
  return apuraDonoDaPromessa({ ...resto, temRetornoVivo: retorno !== null, temCasoAberto });
}

/**
 * O idioma da organização — ninguém está logado quando o motor escreve. Nunca
 * lança:
 */
async function idiomaDaOrganizacao(pool: pg.Pool, tenantId: string): Promise<Idioma> {
  try {
    return (await fatosDaOrganizacao(pool, tenantId)).idioma;
  } catch {
    return 'en';
  }
}

/**
 * Há caso desta conversa esperando uma pessoa? `awaiting_human` e `escalated`
 * são os estados em que a pergunta está com a equipe;
 */
async function temCasoAbertoPg(pool: pg.Pool, tenantId: string, conversationId: string): Promise<boolean> {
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

/**
 * O desfecho do turno do Operador vira registro — e, quando muda o que alguém
 * faria a seguir, vira linha na timeline e item na Central.
 */
export async function registrarDesfecho(
  pool: pg.Pool,
  entrada: {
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
  const { desfecho, dono } = entrada;
  const semDono = dono !== null && !dono.assumida;

  log.info('operador — desfecho do turno', {
    desfecho: desfecho.tipo,
    porque: 'porque' in desfecho ? desfecho.porque : null,
    promessas: entrada.promessasDeclaradas,
    promessa_assumida_por: dono?.assumida === true ? dono.por : null,
    promessa_sem_dono_porque: semDono && dono !== null && !dono.assumida ? dono.porque : null,
    ferramentas: entrada.ferramentasChamadas,
  });

  try {
    await pool.query(
      `insert into event_log (organization_id, event_type, entity_kind, entity_id, status, payload)
       values ($1, 'agent.operator_turn', 'contact', $2, 'done', $3::jsonb)`,
      [
        entrada.tenantId,
        entrada.leadId,
        // Contagens e nomes de ferramenta. NUNCA o texto da promessa: ele é o que
        // o cliente disse, e já vive em `lead_checkpoints`.
        JSON.stringify({
          desfecho: desfecho.tipo,
          porque: 'porque' in desfecho ? desfecho.porque : null,
          // QUAL agente. Sem esta chave a medida do papel só existe agregada por
          // organização, e o painel que a mostra vive na página de UM agente …
          agent_id: entrada.agentId,
          ferramentas_chamadas: entrada.ferramentasChamadas,
          promessas_declaradas: entrada.promessasDeclaradas,
          promessa_assumida_por: dono?.assumida === true ? dono.por : null,
          promessa_sem_dono_porque: dono !== null && !dono.assumida ? dono.porque : null,
          houve_checkpoint: entrada.houveCheckpoint,
          origin_job_id: entrada.originJobId,
        }),
      ],
    );
  } catch (err) {
    log.warn('desfecho do operador não foi registrado', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }

  if (!semDono || dono === null || dono.assumida) return;

  const texto = copyDaPromessaSemDono(
    entrada.promessasDeclaradas,
    dono.porque,
    await idiomaDaOrganizacao(pool, entrada.tenantId),
  );

  try {
    await emitAgentActivityForContact({
      pool,
      organizationId: entrada.tenantId,
      contactId: entrada.leadId,
      type: 'promise_unowned',
      sourceModule: 'agent-operador',
      sourceId: entrada.jobId,
      ...(entrada.agentId !== null ? { agentId: entrada.agentId } : {}),
      reason: texto.title,
      payload: { promessas: entrada.promessasDeclaradas, porque: dono.porque },
    });
  } catch (err) {
    log.warn('linha de promessa sem responsável não foi emitida', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }

  if ('porque' in desfecho && desfecho.porque === 'handoff_humano') return;

  try {
    await insertInboxItem(
      pool,
      entrada.tenantId,
      {
        kind: 'promise_unfulfilled',
        severity: 'warn',
        title: texto.title,
        body: texto.body,
        refKind: 'conversation',
        refId: entrada.conversationId,
      },
      // Por conversa, não por organização: dedupar este kind org-wide engoliria a
      // promessa de OUTRO cliente, que é perder sinal em vez de sobrar ruído.
      'kind_e_ref',
    );
  } catch (err) {
    log.warn('aviso de promessa sem responsável não foi gravado', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }
}
