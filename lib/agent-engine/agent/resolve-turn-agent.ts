
import type pg from 'pg';

import { CLASSIFIER_CONTEXT_MESSAGES, MAX_CLASSIFIER_CONTEXT_MESSAGES, contextoDoClassificador } from '@/lib/ai/classifier-context';

import { consultarJevNoRoteador } from '@/lib/ai/decisao/roteador';
import type { DependenciasDoPonto } from '@/lib/ai/decisao/ponto';

import type { Logger } from '../obs/logger';
import type { LlmEdgeConfig } from '../edge/llm/run-model-call';
import { temIaDeSempre } from '../edge/llm/credentials';
import { agenteDaCampanhaDaConversa } from './agente-da-campanha';
import { agentePorRemetente } from './sender-routing';
import { registrarDecisaoDoRoteador } from './router-decision-log';
import { loadActiveRouter, type LoadedRouter, type RouterMember } from './router-config';
import { roteadorPorRemetente } from './transferir-agente';
import type { PassagemRecebida } from './passagem-do-roteador';
import {
  escolherAgenteDoNumero,
  loadPublishedAgentConfig,
  loadPublishedAgentConfigById,
  type CandidatoNoRastroDoPublico,
  type EscolhaDoNumero,
  type PublishedAgentConfig,
  type RastroDoPublico,
} from './agent-config';
import { classifyIntent, type ClassifierContextMessage, type IntentVerdict } from './intent-classifier';
import {
  avaliarAgentePeloPublico,
  ErroDeLeituraDoPublico,
  filtrarMembrosPeloPublico,
} from './publico-no-roteador';
import { carregarFatosDoContato, type FatosDoContato } from './publico-do-gatilho';
import {
  carregarFatosDoCrmDoContato,
  temFatosDoCrm,
  type LeituraDosFatosDoCrm,
} from './fatos-do-crm-do-contato';
import { corpoDaMensagem, type CorpoDaMensagemRow } from '../edge/crm/get-lead-context';


export interface TurnAgentResolution {
  config: PublishedAgentConfig | null;
  routerId: string | null;
  intentName: string | null;
  confidence: number | null;
  outcome:
    | 'no_router'
    | 'classified'
    | 'sticky'
    | 'reclassified'
    | 'fallback'
    | 'no_match'
    | 'classifier_failed'
    /** A conversa nasceu de uma campanha que declarou agente (migration 0267). */
    | 'campanha';

  flowPointerId?: string | null;

  destinationPipelineId?: string | null;
  destinationStageId?: string | null;

  silencioPeloPublico?: boolean;

  rastroDoPublico?: RastroDoPublico;

  passagemRecebida?: PassagemRecebida;

  passagemAoClienteDoRouter?: string;
}

export interface ResolveTurnAgentDeps {
  log: Logger;

  agenteDaCampanha?: typeof agenteDaCampanhaDaConversa;
  loadActiveRouter?: typeof loadActiveRouter;
  loadPublishedAgentConfigById?: typeof loadPublishedAgentConfigById;
  loadPublishedAgentConfig?: typeof loadPublishedAgentConfig;

  escolherAgenteDoNumero?: typeof escolherAgenteDoNumero;
  classifyIntent?: typeof classifyIntent;

  carregarFatosDoCrmDoContato?: typeof carregarFatosDoCrmDoContato;

  carregarFatosDoPublico?: typeof carregarFatosDoContato;

  consultarJev?: typeof consultarJevNoRoteador;

  jev?: DependenciasDoPonto;
  registrarDecisao?: typeof registrarDecisaoDoRoteador;

  temIaDeSempre?: typeof temIaDeSempre;
}


export type DestinoDoVeredito =
  | {
      membro: RouterMember;
      outcome: 'sticky' | 'classified' | 'reclassified';
      intentName: string | null;
      confidence: number | null;
    }
  | { membro: null; outcome: 'no_match' | 'classifier_failed'; confidence: number | null };


export function vereditoConfiavelDoRoteador(router: LoadedRouter, verdict: IntentVerdict | null): boolean {
  return verdict !== null && verdict.falhou !== true && verdict.intentName !== null &&
    verdict.confidence >= router.minConfidence &&
    router.members.some((m) => m.intentName === verdict.intentName);
}


export function passagemExplicitaPendente(
  activeAgentSetAt: string | Date | null,
  activeAgentTransferAt: string | Date | null,
): boolean {
  if (activeAgentSetAt === null || activeAgentTransferAt === null) return false;
  const handoff = new Date(activeAgentTransferAt).getTime();
  if (!Number.isFinite(handoff)) return false;
  return handoff === new Date(activeAgentSetAt).getTime();
}

export function destinoDoVeredito(
  router: LoadedRouter,
  stickyMember: RouterMember | undefined,
  stickyIntent: string | null,
  verdict: IntentVerdict | null,
  handoffExplicit = false,
): DestinoDoVeredito {


  if (verdict === null) {
    if (stickyMember !== undefined) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: null };
    }
    return { membro: null, outcome: 'classifier_failed', confidence: null };
  }

  const matched =
    verdict.intentName !== null && verdict.confidence >= router.minConfidence
      ? router.members.find((m) => m.intentName === verdict.intentName)
      : undefined;

  if (stickyMember !== undefined) {

    if (matched === undefined || verdict.intentName === stickyIntent) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: verdict.confidence };
    }

    if (handoffExplicit) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: verdict.confidence };
    }
    return { membro: matched, outcome: 'reclassified', intentName: verdict.intentName, confidence: verdict.confidence };
  }


  if (matched !== undefined) {
    return { membro: matched, outcome: 'classified', intentName: verdict.intentName, confidence: verdict.confidence };
  }
  return { membro: null, outcome: 'no_match', confidence: verdict.confidence };
}


export function agenteDoDestino(router: LoadedRouter, destino: DestinoDoVeredito): string {
  return destino.membro?.agentId ?? router.fallbackAgentId ?? 'fallback';
}

export async function resolveTurnAgent(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: {
    tenantId: string;
    leadId: string;
    jobId: string;
    channelSessionId: string;
    conversationId: string;
    signal: string | null;

    signalBody?: string | null;

    signalMessageId?: string | null;
    stickyAgentId: string | null;
    stickyIntent: string | null;

    passagemExplicita?: boolean;

    recentMessages?: ClassifierContextMessage[];
  },
  deps: ResolveTurnAgentDeps,
): Promise<TurnAgentResolution> {
  const startOfRouting = Date.now();
  const _loadActiveRouter = deps.loadActiveRouter ?? loadActiveRouter;
  const _loadAgentById = deps.loadPublishedAgentConfigById ?? loadPublishedAgentConfigById;


  const _selectOfNumber: typeof escolherAgenteDoNumero =
    deps.escolherAgenteDoNumero ??
    (deps.loadPublishedAgentConfig !== undefined
      ? async (db, org, session, contact) => ({
          config: await deps.loadPublishedAgentConfig!(db, org, session, contact),
          motivo: 'primeiro_da_fila' as const,
        })
      : escolherAgenteDoNumero);

  const agentOfNumber = (): Promise<EscolhaDoNumero> =>
    _selectOfNumber(db, input.tenantId, input.channelSessionId, input.leadId);

  const traceOfAudience = (selection: EscolhaDoNumero): Pick<TurnAgentResolution, 'rastroDoPublico'> => {
    const trace = selection.rastro;
    if (trace === undefined) return {};
    deps.log.info('público do agente: quem foi considerado no número (#3722)', {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      contactId: input.leadId,
      escolhido: trace.escolhidoAgentId,
      contatoAvaliado: trace.contatoAvaliado,
      candidatos: trace.candidatos.map((c) => ({
        agente: c.agentName,
        posicao: c.posicao,
        pausado: c.pausado,
        sem_publico: c.semPublico,
        regra: c.decisao?.regra ?? 'nao_avaliado',
        valor: c.decisao?.valor ?? null,
      })),
    });
    return { rastroDoPublico: trace };
  };
  const _classifyIntent = deps.classifyIntent ?? classifyIntent;
  const _loadFactsOfCrm = deps.carregarFatosDoCrmDoContato ?? carregarFatosDoCrmDoContato;
  const _queryJev = deps.consultarJev ?? consultarJevNoRoteador;



  let routerLoaded = false;
  let hasRulesOfSender = false;
  try {
    const routerOfNumber = await _loadActiveRouter(db, input.tenantId, input.channelSessionId);
    routerLoaded = true;
    hasRulesOfSender = routerOfNumber !== null && roteadorPorRemetente(routerOfNumber);
    if (routerOfNumber && hasRulesOfSender) {
      const { agentId, reserved } = await agentePorRemetente(db, input, routerOfNumber);


      const destino = agentId ?? routerOfNumber.fallbackAgentId;
      const config = destino ? await _loadAgentById(db, input.tenantId, destino) : null;
      if (!config) throw new Error('sender_route_agent_unpublished');
      if (!agentId && reserved.has(config.agentId)) throw new Error('sender_route_reserved_fallback');
      return {
        config, routerId: routerOfNumber.id, intentName: agentId ? 'remetente_autorizado' : null,
        confidence: null, outcome: agentId ? 'classified' : 'fallback',
      };
    }


    const _agentFromCampaign = deps.agenteDaCampanha ?? agenteDaCampanhaDaConversa;
    const idFromCampaign = await _agentFromCampaign(db, input.tenantId, input.conversationId);
    if (idFromCampaign !== null) {
      const config = await _loadAgentById(db, input.tenantId, idFromCampaign);
      if (config !== null) {
        return { config, routerId: null, intentName: null, confidence: null, outcome: 'campanha' };
      }
      deps.log.warn('agente da campanha sem versão publicada; seguindo pela régua do número', {
        tenantId: input.tenantId,
        conversationId: input.conversationId,
      });
    }

    if (routerOfNumber === null) {
      const selectionLocal = await agentOfNumber();
      if (selectionLocal.motivo === 'publico_barrou') {
        deps.log.info(
          'turno sem agente — nenhum agente publicado no número aceita o público deste contato (#3722)',
          { tenantId: input.tenantId, conversationId: input.conversationId, contactId: input.leadId },
        );
      }
      return {
        config: selectionLocal.config,
        routerId: null,
        intentName: null,
        confidence: null,
        outcome: 'no_router',
        ...(selectionLocal.motivo === 'publico_barrou' ? { silencioPeloPublico: true } : {}),
        ...traceOfAudience(selectionLocal),
      };
    }



    const _loadFactsOfAudience = deps.carregarFatosDoPublico ?? carregarFatosDoContato;
    let factsOfAudiencePromise: Promise<FatosDoContato> | null = null;
    const readFactsOfAudience = (): Promise<FatosDoContato> => {
      if (factsOfAudiencePromise === null) {
        factsOfAudiencePromise = _loadFactsOfAudience(db, input.tenantId, input.leadId).catch((cause) => {


          throw new ErroDeLeituraDoPublico(cause);
        });
      }
      return factsOfAudiencePromise;
    };
    const filterOfAudience = await filtrarMembrosPeloPublico(routerOfNumber, readFactsOfAudience);
    const router = filterOfAudience.router;



    let candidateOfFallback: CandidatoNoRastroDoPublico | null = null;
    let traceRecorded = false;


    const withTraceOfAudience = (r: TurnAgentResolution): TurnAgentResolution => {
      if (filterOfAudience.rastro === null) return r;
      const candidates =
        candidateOfFallback === null
          ? filterOfAudience.rastro.candidatos
          : [...filterOfAudience.rastro.candidatos, candidateOfFallback];
      const blocked = filterOfAudience.barrados + (candidateOfFallback?.decisao?.passa === false ? 1 : 0);
      const traceLocal: RastroDoPublico = {
        ...filterOfAudience.rastro,
        candidatos: candidates,
        barrados: blocked,
        escolhidoAgentId: r.config?.agentId ?? null,
        ...(r.silencioPeloPublico ? { motivo: 'publico_barrou' as const } : {}),
      };
      if (!traceRecorded) {
        traceRecorded = true;
        deps.log.info('público do agente: membros do roteador considerados (#3722)', {
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          contactId: input.leadId,
          origem: 'roteador',
          escolhido: traceLocal.escolhidoAgentId,
          barrados: blocked,
          motivo: traceLocal.motivo ?? null,
          candidatos: traceLocal.candidatos.map((c) => ({
            agente: c.agentName,
            posicao: c.posicao,
            sem_publico: c.semPublico,
            regra: c.decisao?.regra ?? 'nao_avaliado',
            valor: c.decisao?.valor ?? null,
          })),
        });
      }
      return { ...r, rastroDoPublico: traceLocal };
    };


    const resolveFallback = async (
      outcome: 'no_match' | 'classifier_failed',
      confidence: number | null,
    ): Promise<TurnAgentResolution> => {
      if (router.fallbackAgentId === null) {


        const selectionLocal2 = await agentOfNumber();
        if (selectionLocal2.motivo === 'publico_barrou') {


          deps.log.info('resolve-turn-agent: público do agente do número barrou o contato — turno silenciado', {
            routerId: router.id,
            outcome,
            contactId: input.leadId,
          });
          return {
            config: null,
            routerId: router.id,
            intentName: null,
            confidence,
            outcome,
            silencioPeloPublico: true,
            ...traceOfAudience(selectionLocal2),
          };
        }
        if (selectionLocal2.config === null) {
          deps.log.warn('resolve-turn-agent: router sem fallback e sessão sem agente publicado — turno cai no genérico', {
            routerId: router.id,
            outcome,
          });
        }
        return {
          config: selectionLocal2.config,
          routerId: router.id,
          intentName: null,
          confidence,
          outcome,
          ...traceOfAudience(selectionLocal2),
        };
      }


      const agentConfig = await _loadAgentById(db, input.tenantId, router.fallbackAgentId);


      if (agentConfig !== null) {
        const evaluated = await avaliarAgentePeloPublico(
          agentConfig.agentId,
          agentConfig.agentName,
          agentConfig.publico,
          readFactsOfAudience,
          router.members.length,
        );
        if (evaluated !== null) {
          candidateOfFallback = evaluated;
          if (evaluated.decisao?.passa === false) {
            deps.log.info('resolve-turn-agent: público barrou o fallback do roteador — turno silenciado (#3722)', {
              routerId: router.id,
              outcome,
              fallbackAgentId: agentConfig.agentId,
              regra: evaluated.decisao.regra,
            });
            return {
              config: null,
              routerId: router.id,
              intentName: null,
              confidence,
              outcome,
              silencioPeloPublico: true,
            };
          }
        }
      }
      if (agentConfig === null) {


        deps.log.warn('resolve-turn-agent: fallbackAgentId sem versão publicada — turno cai no genérico', {
          routerId: router.id,
          fallbackAgentId: router.fallbackAgentId,
        });
      }
      return {
        config: agentConfig,
        routerId: router.id,
        intentName: null,
        confidence,
        outcome: outcome === 'classifier_failed' ? 'classifier_failed' : agentConfig === null ? 'no_match' : 'fallback',
      };
    };


    const loadMatchedOrFallback = async (
      outcome: 'sticky' | 'classified' | 'reclassified',
      member: RouterMember,
      intentName: string | null,
      confidence: number | null,
    ): Promise<TurnAgentResolution> => {
      const agentId = member.agentId;
      const config = await _loadAgentById(db, input.tenantId, agentId);
      if (config === null) {
        deps.log.warn('resolve-turn-agent: agente casado sem versão publicada — tentando fallback do router', {
          routerId: router.id,
          matchedOutcome: outcome,
          agentId,
        });
        return resolveFallback('no_match', confidence);
      }


      const handoffLocal: PassagemRecebida | null =
        outcome !== 'reclassified' || input.stickyAgentId === null
          ? null
          : {
              agenteAnteriorId: input.stickyAgentId,
              agenteAnteriorNome:
                (await _loadAgentById(db, input.tenantId, input.stickyAgentId).catch(() => null))
                  ?.agentName ?? null,
            };


      const handoffToCustomerOfRouter =
        outcome === 'reclassified' && input.stickyAgentId !== null
          ? router.passagemAoCliente
          : undefined;
      return {
        config,
        routerId: router.id,
        intentName,
        confidence,
        outcome,
        ...(handoffLocal !== null ? { passagemRecebida: handoffLocal } : {}),
        ...(handoffToCustomerOfRouter !== undefined && handoffToCustomerOfRouter !== null
          ? { passagemAoClienteDoRouter: handoffToCustomerOfRouter }
          : {}),


        flowPointerId: outcome === 'sticky' ? null : (member.flowPointerId ?? null),
        destinationPipelineId: member.destinationPipelineId ?? null,
        destinationStageId: member.destinationStageId ?? null,
      };
    };



    const stickyMember =
      router.sticky && input.stickyAgentId !== null
        ? router.members.find((m) => m.agentId === input.stickyAgentId)
        : undefined;



    if (filterOfAudience.avaliado && filterOfAudience.elegiveis === 0) {
      deps.log.info('público do agente barrou todos os membros do roteador — turno sem classificador (#3722)', {
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        contactId: input.leadId,
        barrados: filterOfAudience.barrados,
      });
      return withTraceOfAudience(await resolveFallback('no_match', null));
    }


    if (input.signal === null) {
      if (stickyMember !== undefined) {
        return withTraceOfAudience(await loadMatchedOrFallback('sticky', stickyMember, input.stickyIntent, null));
      }
      return withTraceOfAudience(await resolveFallback('no_match', null));
    }


    let readOfFacts: Promise<LeituraDosFatosDoCrm> | null = null;
    const factsOfTurn = (): Promise<LeituraDosFatosDoCrm> => {
      readOfFacts ??= (async () => {
        const read = await _loadFactsOfCrm(db, input.tenantId, input.leadId);
        if (read.motivo !== null) {
          deps.log.warn('classificador: sem fatos do CRM — turno classifica só com o texto (#3917)', {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            contactId: input.leadId,
            motivo: read.motivo,
          });
        } else if (temFatosDoCrm(read.fatos)) {
          deps.log.info('classificador: fatos do CRM do contato no contexto (#3917)', {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            contactId: input.leadId,
            funis: read.fatos.funis.length,
            etapas: read.fatos.funis.reduce((total, f) => total + f.etapas.length, 0),
            etiquetas: read.fatos.etiquetas.length,
          });
        }
        return read;
      })();
      return readOfFacts;
    };



    const recentMessages = contextoDoClassificador(input.recentMessages ?? [], router.contextMessageCount ?? CLASSIFIER_CONTEXT_MESSAGES);
    const jev = _queryJev(
      db,
      {
        organizationId: input.tenantId,
        mensagem: input.signalBody === undefined ? input.signal : (input.signalBody ?? ''),
        membros: router.members,
        contactId: input.leadId,
        jobId: input.jobId,

        fatosDoCrmDoTurno: () => factsOfTurn().then((l) => l.fatos),
      },
      deps.jev,
    );



    const mode = await (jev.modo ?? Promise.resolve('comparacao'));
    const stateRead = await jev.estado;
    const classify = async () => {
      const readLocal = await factsOfTurn();
      return _classifyIntent(
        db, llmCfg,
        { tenantId: input.tenantId, leadId: input.leadId, jobId: input.jobId, router, signal: input.signal!, recentMessages, fatosDoCrm: readLocal.fatos },
        { log: deps.log },
      );
    };


    const independent = mode === 'sob_demanda' && stateRead === 'decidindo' &&
      await (deps.temIaDeSempre ?? temIaDeSempre)(db, llmCfg, input.tenantId, router.classifierProvider);
    const comparison = independent ? null : classify();
    const selectionIndependent = independent ? await jev.escolha : null;
    const jevTrusted = vereditoConfiavelDoRoteador(router, selectionIndependent?.veredito ?? null);
    const verdict = comparison !== null ? await comparison : jevTrusted ? null : await classify();


    const aiReplied = verdict !== null && verdict.falhou !== true;
    const stateOfJev = independent ? 'decidindo' : aiReplied ? await jev.estado : null;
    const ofJev = independent
      ? jevTrusted ? selectionIndependent : null
      : stateOfJev === 'decidindo' ? await jev.escolha : null;
    const verdictOfTurn = ofJev?.veredito ?? verdict;


    const withoutHandoff = destinoDoVeredito(router, stickyMember, input.stickyIntent, verdictOfTurn);
    let destino = destinoDoVeredito(
      router, stickyMember, input.stickyIntent, verdictOfTurn, input.passagemExplicita === true,
    );
    if (input.passagemExplicita === true && destino.outcome === 'sticky' && withoutHandoff.outcome === 'reclassified' && stickyMember !== undefined) {
      const configOfPast = await _loadAgentById(db, input.tenantId, stickyMember.agentId);
      if (configOfPast === null || configOfPast.pausedAt) {
        destino = withoutHandoff;
        deps.log.warn('a passagem explícita não segura o agente: o destino não responde — vale o classificador (#4318)', {
          conversationId: input.conversationId,
          agentePassadoId: stickyMember.agentId,
          motivo: configOfPast === null ? 'sem_versao_publicada' : 'pausado',
          intentDoClassificador: verdictOfTurn?.intentName ?? null,
        });
      } else {
        deps.log.info('a passagem explícita segurou o agente contra a reclassificação (#4318)', {
          conversationId: input.conversationId,
          agentePassadoId: stickyMember.agentId,
          intentDaPassagem: input.stickyIntent,
          intentDoClassificador: verdictOfTurn?.intentName ?? null,
          confidence: verdictOfTurn?.confidence ?? null,
        });
      }
    }

    jev.observar({
      conversationId: input.conversationId,
      messageId: input.signalMessageId ?? null,
      rotuloDe: (v) => agenteDoDestino(router, destinoDoVeredito(router, stickyMember, input.stickyIntent, v)),

      vereditoDaIa: !independent && aiReplied ? verdict : null,
      decidiu: ofJev !== null,

      aIaCobriu: stateOfJev === 'decidindo' && ofJev === null && aiReplied,
    });

    const result = await (destino.membro !== null
      ? loadMatchedOrFallback(destino.outcome, destino.membro, destino.intentName, destino.confidence)
      : resolveFallback(destino.outcome, destino.confidence));
    const reasonFallback = !independent || jevTrusted ? null
      : selectionIndependent === null ? 'falha_jev'
      : selectionIndependent.veredito.intentName === null ? 'sem_intencao'
      : selectionIndependent.veredito.confidence < router.minConfidence ? 'baixa_confianca'
      : 'intencao_invalida';
    await (deps.registrarDecisao ?? registrarDecisaoDoRoteador)(db, {
      organizationId: input.tenantId, routerId: router.id, conversationId: input.conversationId,
      messageId: input.signalMessageId ?? null, jobId: input.jobId,
      modo: independent ? 'jev_sob_demanda' : stateRead === 'decidindo' ? 'jev_comparacao' : 'tradicional_comparacao',
      contextMessageCount: recentMessages.length,
      origem: independent ? ofJev ? 'jev' : 'reserva' : ofJev ? 'jev' : 'tradicional',
      motivoReserva: reasonFallback,
      intentJev: selectionIndependent?.veredito.intentName ?? ofJev?.veredito.intentName ?? null,
      intentTradicional: verdict?.intentName ?? null,
      jev: selectionIndependent ?? ofJev,
      jevSolicitado: stateRead !== 'desligada',
      chamouTradicional: comparison !== null || !jevTrusted,
      resultado: result,
      tempoTotalMs: Date.now() - startOfRouting,
    });
    return withTraceOfAudience(result);
  } catch (err) {


    if (err instanceof ErroDeLeituraDoPublico) throw err;
    deps.log.warn('resolve-turn-agent: erro inesperado no router — turno cai no fluxo sem router', {
      error: err instanceof Error ? err.message : String(err),
    });

    if (!routerLoaded || hasRulesOfSender) throw err;


    const selectionLocal3 = await agentOfNumber();
    return {
      config: selectionLocal3.config,
      routerId: null, intentName: null, confidence: null, outcome: 'classifier_failed',
      ...(selectionLocal3.motivo === 'publico_barrou' ? { silencioPeloPublico: true } : {}),
    };
  }
}

/** One read-only selection before operation policy. A real queue job supplies correlation. */
export async function resolveConversationTurn(
  db: pg.Pool,
  llmCfg: LlmEdgeConfig,
  input: {
    tenantId: string;
    leadId: string;
    jobId: string;
    conversationId: string;
    channelSessionId: string;
    inbound: boolean;
  },
  deps: ResolveTurnAgentDeps,
): Promise<TurnAgentResolution> {

  const { rows } = await db.query<{
    active_ai_agent_id: string | null;
    active_intent: string | null;
    active_agent_set_at: string | Date | null;
    active_agent_transfer_at: string | Date | null;
  }>(
    'select active_ai_agent_id,active_intent,active_agent_set_at,active_agent_transfer_at from conversations where organization_id=$1 and id=$2',
    [input.tenantId, input.conversationId],
  );
  const signalRow = input.inbound
    ? (await db.query<{ id: string } & CorpoDaMensagemRow>(
        "select id,body,type,media_url,media_storage_path,media_derived_text from messages where organization_id=$1 and conversation_id=$2 and direction='inbound' order by sent_at desc,created_at desc,id desc limit 1",
        [input.tenantId, input.conversationId],
      )).rows[0] ?? null
    : null;

  // (#617):
  const signal =
    signalRow !== null && (signalRow.body !== null || (signalRow.media_derived_text ?? '').trim() !== '')
      ? corpoDaMensagem(signalRow)
      : null;

  const signalBody = signalRow?.body ?? null;



  let recentMessages: ClassifierContextMessage[] = [];
  if (signalRow !== null && signal !== null) {
    const { rows: contextRows } = await db.query<{ direction: 'inbound' | 'outbound' } & CorpoDaMensagemRow>(
      `select direction,body,type,media_url,media_storage_path,media_derived_text from messages
       where organization_id=$1 and conversation_id=$2 and (body is not null or media_derived_text is not null) and id<>$3
       order by sent_at desc,created_at desc,id desc limit $4`,
      [input.tenantId, input.conversationId, signalRow.id, MAX_CLASSIFIER_CONTEXT_MESSAGES],
    );
    recentMessages = contextRows
      .map((r) => ({ direction: r.direction, body: corpoDaMensagem(r) }))
      .reverse();
  }

  return resolveTurnAgent(db, llmCfg, {
    ...input,
    signal,
    signalBody,
    signalMessageId: signalRow?.id ?? null,
    recentMessages,
    stickyAgentId: rows[0]?.active_ai_agent_id ?? null,
    stickyIntent: rows[0]?.active_intent ?? null,
    passagemExplicita: passagemExplicitaPendente(
      rows[0]?.active_agent_set_at ?? null,
      rows[0]?.active_agent_transfer_at ?? null,
    ),
  }, deps);
}
