/**
 * Resolvedor do turno do Intent Router (Fase 3 — Task 4): decide QUAL agente
 * atende o turno — sticky → classificação → fallback → genérico.
 */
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
  config: PublishedAgentConfig | null; // null ⇒ turno segue no genérico (comportamento atual)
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
  /**
   * Fluxo de atendimento que o membro casado aponta (migration 0394; 0237 na branch do autor). O turno
   * começa o fluxo para o contato; `null` = nenhum.
   */
  flowPointerId?: string | null;
  /** Funil/etapa de DESTINO da intenção casada (#2155). Valem também em sticky: */
  destinationPipelineId?: string | null;
  destinationStageId?: string | null;
  /**
   * O PÚBLICO do agente barrou este contato (#3722) e nenhum outro agente do
   * número o aceita.
   */
  silencioPeloPublico?: boolean;
  /**
   * O RASTRO da decisão do público neste turno (#3722): a fila de candidatos do
   * número, a posição de cada um e a regra que o liberou ou barrou.
   */
  rastroDoPublico?: RastroDoPublico;
  /**
   * A PASSAGEM AUTOMÁTICA do roteador (#4363): presente SÓ quando o desfecho é
   * `reclassified` — o agente deste turno herdou a conversa do que atendia até …
   */
  passagemRecebida?: PassagemRecebida;
  /**
   * A FRASE que o roteador manda ao CLIENTE na troca automática (#4363,
   * `ai_routers.passagem_ao_cliente`) — a outra metade do aviso.
   */
  passagemAoClienteDoRouter?: string;
}

export interface ResolveTurnAgentDeps {
  log: Logger;
  /** Injetável para o teste não precisar de banco. */
  agenteDaCampanha?: typeof agenteDaCampanhaDaConversa;
  loadActiveRouter?: typeof loadActiveRouter;
  loadPublishedAgentConfigById?: typeof loadPublishedAgentConfigById;
  loadPublishedAgentConfig?: typeof loadPublishedAgentConfig;
  /** A escolha do agente do número (#3722). Default: a régua real, com público. */
  escolherAgenteDoNumero?: typeof escolherAgenteDoNumero;
  classifyIntent?: typeof classifyIntent;
  /**
   * Os fatos do CRM que o classificador recebe (#3917). Default: a leitura real
   * (`fatos-do-crm-do-contato.ts`), que NUNCA lança e devolve o motivo quando …
   */
  carregarFatosDoCrmDoContato?: typeof carregarFatosDoCrmDoContato;
  /**
   * Os fatos do contato para a régua do PÚBLICO no roteador (#3722, fatia 2).
   * Default:
   */
  carregarFatosDoPublico?: typeof carregarFatosDoContato;
  /** O Jev ao lado do classificador (`lib/ai/decisao/roteador.ts`). */
  consultarJev?: typeof consultarJevNoRoteador;
  /** Chave e `fetch` do Jev — dublês só no teste. Default: a chave da organização e o egress com allowlist. */
  jev?: DependenciasDoPonto;
  registrarDecisao?: typeof registrarDecisaoDoRoteador;
  /** Default: a mesma resolução de chave que a IA de sempre faz antes de sair. */
  temIaDeSempre?: typeof temIaDeSempre;
}

/**
 * Regras 2 a 5 sobre UM veredito, sem carregar agente nenhum: o membro que ele
 * escolhe (e com que desfecho), ou o caminho da reserva.
 */
export type DestinoDoVeredito =
  | {
      membro: RouterMember;
      outcome: 'sticky' | 'classified' | 'reclassified';
      intentName: string | null;
      confidence: number | null;
    }
  | { membro: null; outcome: 'no_match' | 'classifier_failed'; confidence: number | null };

/** Mesma condição para dispensar a reserva no turno e na prévia do painel. */
export function vereditoConfiavelDoRoteador(router: LoadedRouter, verdict: IntentVerdict | null): boolean {
  return verdict !== null && verdict.falhou !== true && verdict.intentName !== null &&
    verdict.confidence >= router.minConfidence &&
    router.members.some((m) => m.intentName === verdict.intentName);
}

/** A PASSAGEM EXPLÍCITA ainda está de pé? (#4318) */
export function passagemExplicitaPendente(
  activeAgentSetAt: string | Date | null,
  activeAgentTransferAt: string | Date | null,
): boolean {
  if (activeAgentSetAt === null || activeAgentTransferAt === null) return false;
  const passagem = new Date(activeAgentTransferAt).getTime();
  if (!Number.isFinite(passagem)) return false;
  return passagem === new Date(activeAgentSetAt).getTime();
}

export function destinoDoVeredito(
  router: LoadedRouter,
  stickyMember: RouterMember | undefined,
  stickyIntent: string | null,
  verdict: IntentVerdict | null,
  passagemExplicita = false,
): DestinoDoVeredito {
  // regra 4: classificador falhou — um `null` é informação mais pobre que
  // "sem sinal", nunca deve derrubar a stickiness (review T4 finding 1).
  if (verdict === null) {
    if (stickyMember !== undefined) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: null };
    }
    return { membro: null, outcome: 'classifier_failed', confidence: null };
  }

  const casado =
    verdict.intentName !== null && verdict.confidence >= router.minConfidence
      ? router.members.find((m) => m.intentName === verdict.intentName)
      : undefined;

  if (stickyMember !== undefined) {
    // regra 2: só troca se a intenção vier DIFERENTE da sticky, com confiança.
    if (casado === undefined || verdict.intentName === stickyIntent) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: verdict.confidence };
    }
    // regra 2b (#4318): a passagem EXPLÍCITA é mais forte que o sticky comum.
    if (passagemExplicita) {
      return { membro: stickyMember, outcome: 'sticky', intentName: stickyIntent, confidence: verdict.confidence };
    }
    return { membro: casado, outcome: 'reclassified', intentName: verdict.intentName, confidence: verdict.confidence };
  }

  // sem sticky (regra 3).
  if (casado !== undefined) {
    return { membro: casado, outcome: 'classified', intentName: verdict.intentName, confidence: verdict.confidence };
  }
  return { membro: null, outcome: 'no_match', confidence: verdict.confidence };
}

/** O agente a que o destino leva, para comparar o Jev com a IA de sempre: */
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
    /** Texto que o cliente digitou na última inbound ('' para mídia) — o Jev, R4. */
    signalBody?: string | null;
    /** A mensagem de onde o `signal` saiu — amarra a observação do Jev a ela. */
    signalMessageId?: string | null;
    stickyAgentId: string | null;
    stickyIntent: string | null;
    /**
     * A passagem EXPLÍCITA (#4318) ainda vale para este turno: a conversa foi
     * passada de propósito para o agente sticky e ele ainda não atendeu nenhum …
     */
    passagemExplicita?: boolean;
    /** Mensagens anteriores ao signal, mais antiga → mais recente. Default []. */
    recentMessages?: ClassifierContextMessage[];
  },
  deps: ResolveTurnAgentDeps,
): Promise<TurnAgentResolution> {
  const inicioDoRoteamento = Date.now();
  const _loadActiveRouter = deps.loadActiveRouter ?? loadActiveRouter;
  const _loadAgentById = deps.loadPublishedAgentConfigById ?? loadPublishedAgentConfigById;
  // A ESCOLHA do agente do número, com o público (#3722). Quando o teste injeta
  // só `loadPublishedAgentConfig`, ela é derivada dele — a régua do público não …
  const _escolherDoNumero: typeof escolherAgenteDoNumero =
    deps.escolherAgenteDoNumero ??
    (deps.loadPublishedAgentConfig !== undefined
      ? async (db, org, sessao, contato) => ({
          config: await deps.loadPublishedAgentConfig!(db, org, sessao, contato),
          motivo: 'primeiro_da_fila' as const,
        })
      : escolherAgenteDoNumero);
  /** O agente do número para ESTE contato, com o motivo (público incluído). */
  const agenteDoNumero = (): Promise<EscolhaDoNumero> =>
    _escolherDoNumero(db, input.tenantId, input.channelSessionId, input.leadId);
  /**
   * O rastro do público (#3722), registrado UMA vez por turno e devolvido na
   * resolução.
   */
  const rastroDoPublico = (escolha: EscolhaDoNumero): Pick<TurnAgentResolution, 'rastroDoPublico'> => {
    const rastro = escolha.rastro;
    if (rastro === undefined) return {};
    deps.log.info('público do agente: quem foi considerado no número (#3722)', {
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      contactId: input.leadId,
      escolhido: rastro.escolhidoAgentId,
      contatoAvaliado: rastro.contatoAvaliado,
      candidatos: rastro.candidatos.map((c) => ({
        agente: c.agentName,
        posicao: c.posicao,
        pausado: c.pausado,
        sem_publico: c.semPublico,
        regra: c.decisao?.regra ?? 'nao_avaliado',
        valor: c.decisao?.valor ?? null,
      })),
    });
    return { rastroDoPublico: rastro };
  };
  const _classifyIntent = deps.classifyIntent ?? classifyIntent;
  const _carregarFatosDoCrm = deps.carregarFatosDoCrmDoContato ?? carregarFatosDoCrmDoContato;
  const _consultarJev = deps.consultarJev ?? consultarJevNoRoteador;

  // As duas marcas decidem o `catch`: sem o roteador carregado não se sabe se
  // há regra por remetente, e cair no agente da sessão aí seria atender pelo …
  let roteadorCarregado = false;
  let temRegrasDeRemetente = false;
  try {
    const roteadorDoNumero = await _loadActiveRouter(db, input.tenantId, input.channelSessionId);
    roteadorCarregado = true;
    temRegrasDeRemetente = roteadorDoNumero !== null && roteadorPorRemetente(roteadorDoNumero);
    if (roteadorDoNumero && temRegrasDeRemetente) {
      const { agentId, reserved } = await agentePorRemetente(db, input, roteadorDoNumero);
      // O canal opera em modo de identidade: agentes internos nunca entram por
      // classificação, campanha, sticky antigo ou fallback genérico.
      const destino = agentId ?? roteadorDoNumero.fallbackAgentId;
      const config = destino ? await _loadAgentById(db, input.tenantId, destino) : null;
      if (!config) throw new Error('sender_route_agent_unpublished');
      if (!agentId && reserved.has(config.agentId)) throw new Error('sender_route_reserved_fallback');
      return {
        config, routerId: roteadorDoNumero.id, intentName: agentId ? 'remetente_autorizado' : null,
        confidence: null, outcome: agentId ? 'classified' : 'fallback',
      };
    }
    // ACIMA do roteador de propósito. O roteador é do NÚMERO e classifica
    // assunto;
    const _agenteDaCampanha = deps.agenteDaCampanha ?? agenteDaCampanhaDaConversa;
    const idDaCampanha = await _agenteDaCampanha(db, input.tenantId, input.conversationId);
    if (idDaCampanha !== null) {
      const config = await _loadAgentById(db, input.tenantId, idDaCampanha);
      if (config !== null) {
        return { config, routerId: null, intentName: null, confidence: null, outcome: 'campanha' };
      }
      deps.log.warn('agente da campanha sem versão publicada; seguindo pela régua do número', {
        tenantId: input.tenantId,
        conversationId: input.conversationId,
      });
    }

    if (roteadorDoNumero === null) {
      const escolha = await agenteDoNumero();
      if (escolha.motivo === 'publico_barrou') {
        deps.log.info(
          'turno sem agente — nenhum agente publicado no número aceita o público deste contato (#3722)',
          { tenantId: input.tenantId, conversationId: input.conversationId, contactId: input.leadId },
        );
      }
      return {
        config: escolha.config,
        routerId: null,
        intentName: null,
        confidence: null,
        outcome: 'no_router',
        ...(escolha.motivo === 'publico_barrou' ? { silencioPeloPublico: true } : {}),
        ...rastroDoPublico(escolha),
      };
    }

    // O membro que não atende este contato não pode ser OFERECIDO ao
    // classificador:
    const _carregarFatosDoPublico = deps.carregarFatosDoPublico ?? carregarFatosDoContato;
    let fatosDoPublicoPromessa: Promise<FatosDoContato> | null = null;
    const lerFatosDoPublico = (): Promise<FatosDoContato> => {
      if (fatosDoPublicoPromessa === null) {
        fatosDoPublicoPromessa = _carregarFatosDoPublico(db, input.tenantId, input.leadId).catch((causa) => {
          // Erro de LEITURA não se decide no escuro: sobe tipado, e o `catch`
          // geral re-lança para a fila re-tentar o job.
          throw new ErroDeLeituraDoPublico(causa);
        });
      }
      return fatosDoPublicoPromessa;
    };
    const filtroDoPublico = await filtrarMembrosPeloPublico(roteadorDoNumero, lerFatosDoPublico);
    const router = filtroDoPublico.router;

    // O fallback do router, quando o público o avalia: entra no MESMO rastro dos
    // membros (`posicao` logo depois deles) para o operador ver por que ele não …
    let candidatoDoFallback: CandidatoNoRastroDoPublico | null = null;
    let rastroRegistrado = false;

    /**
     * Anexa o rastro do público do ROTEADOR à resolução e o registra UMA vez no
     * log do turno.
     */
    const comRastroDoPublico = (r: TurnAgentResolution): TurnAgentResolution => {
      if (filtroDoPublico.rastro === null) return r;
      const candidatos =
        candidatoDoFallback === null
          ? filtroDoPublico.rastro.candidatos
          : [...filtroDoPublico.rastro.candidatos, candidatoDoFallback];
      const barrados = filtroDoPublico.barrados + (candidatoDoFallback?.decisao?.passa === false ? 1 : 0);
      const rastro: RastroDoPublico = {
        ...filtroDoPublico.rastro,
        candidatos,
        barrados,
        escolhidoAgentId: r.config?.agentId ?? null,
        ...(r.silencioPeloPublico ? { motivo: 'publico_barrou' as const } : {}),
      };
      if (!rastroRegistrado) {
        rastroRegistrado = true;
        deps.log.info('público do agente: membros do roteador considerados (#3722)', {
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          contactId: input.leadId,
          origem: 'roteador',
          escolhido: rastro.escolhidoAgentId,
          barrados,
          motivo: rastro.motivo ?? null,
          candidatos: rastro.candidatos.map((c) => ({
            agente: c.agentName,
            posicao: c.posicao,
            sem_publico: c.semPublico,
            regra: c.decisao?.regra ?? 'nao_avaliado',
            valor: c.decisao?.valor ?? null,
          })),
        });
      }
      return { ...r, rastroDoPublico: rastro };
    };

    // fallback do router ou genérico — usado pelas regras 4, 5, 6 e 7.
    const resolveFallback = async (
      outcome: 'no_match' | 'classifier_failed',
      confidence: number | null,
    ): Promise<TurnAgentResolution> => {
      if (router.fallbackAgentId === null) {
        // Regra 5: sem fallback declarado, quem atende é o agente publicado da
        // SESSÃO — o comportamento de antes do router existir.
        const escolha = await agenteDoNumero();
        if (escolha.motivo === 'publico_barrou') {
          // #3722: o agente do número existe, mas o público dele barra este
          // contato. O genérico NÃO assume — silêncio, como na regra do número.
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
            ...rastroDoPublico(escolha),
          };
        }
        if (escolha.config === null) {
          deps.log.warn('resolve-turn-agent: router sem fallback e sessão sem agente publicado — turno cai no genérico', {
            routerId: router.id,
            outcome,
          });
        }
        return {
          config: escolha.config,
          routerId: router.id,
          intentName: null,
          confidence,
          outcome,
          ...rastroDoPublico(escolha),
        };
      }
      // O nome `agentConfig` não é estilo: é o que a cerca
      // `knobs-da-versao-publicada-sao-aplicados` enxerga como CONSUMIDOR do …
      const agentConfig = await _loadAgentById(db, input.tenantId, router.fallbackAgentId);
      // #3722 fatia 2: o fallback também tem público. Se a régua o barra, ele
      // NÃO assume — nem como "membro padrão/none".
      if (agentConfig !== null) {
        const avaliado = await avaliarAgentePeloPublico(
          agentConfig.agentId,
          agentConfig.agentName,
          agentConfig.publico,
          lerFatosDoPublico,
          router.members.length,
        );
        if (avaliado !== null) {
          candidatoDoFallback = avaliado;
          if (avaliado.decisao?.passa === false) {
            deps.log.info('resolve-turn-agent: público barrou o fallback do roteador — turno silenciado (#3722)', {
              routerId: router.id,
              outcome,
              fallbackAgentId: agentConfig.agentId,
              regra: avaliado.decisao.regra,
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
        // regra 7: fallback também sem versão publicada — fim legítimo da
        // linha, mas o outcome que já explicava a causa (classifier_failed) …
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

    // carrega o agente casado (sticky/classificado/reclassificado);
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
      // #4363 — a TROCA AUTOMÁTICA diz de quem a conversa veio, para o agente
      // novo se apresentar e continuar.
      const passagem: PassagemRecebida | null =
        outcome !== 'reclassified' || input.stickyAgentId === null
          ? null
          : {
              agenteAnteriorId: input.stickyAgentId,
              agenteAnteriorNome:
                (await _loadAgentById(db, input.tenantId, input.stickyAgentId).catch(() => null))
                  ?.agentName ?? null,
            };
      // #4363 — a FRASE do cliente, quando o roteador tem uma ligada. Só no
      // turno da troca:
      const passagemAoClienteDoRouter =
        outcome === 'reclassified' && input.stickyAgentId !== null
          ? router.passagemAoCliente
          : undefined;
      return {
        config,
        routerId: router.id,
        intentName,
        confidence,
        outcome,
        ...(passagem !== null ? { passagemRecebida: passagem } : {}),
        ...(passagemAoClienteDoRouter !== undefined && passagemAoClienteDoRouter !== null
          ? { passagemAoClienteDoRouter }
          : {}),
        // Só a intenção casada AGORA começa roteiro. Sticky é o mesmo assunto da
        // conversa em curso:
        flowPointerId: outcome === 'sticky' ? null : (member.flowPointerId ?? null),
        destinationPipelineId: member.destinationPipelineId ?? null,
        destinationStageId: member.destinationStageId ?? null,
      };
    };

    // sticky elegível: config liga sticky E o agente ainda é membro do router
    // (membro removido ⇒ trata como sem sticky, decisão segura — ver report).
    const stickyMember =
      router.sticky && input.stickyAgentId !== null
        ? router.members.find((m) => m.agentId === input.stickyAgentId)
        : undefined;

    // #3722 fatia 2: TODOS os membros barrados. Não há o que perguntar ao
    // classificador — a resposta só poderia ser "nenhuma" —, então nenhum …
    if (filtroDoPublico.avaliado && filtroDoPublico.elegiveis === 0) {
      deps.log.info('público do agente barrou todos os membros do roteador — turno sem classificador (#3722)', {
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        contactId: input.leadId,
        barrados: filtroDoPublico.barrados,
      });
      return comRastroDoPublico(await resolveFallback('no_match', null));
    }

    // regra 6: sem mensagem inbound (follow-up) — nunca classifica.
    if (input.signal === null) {
      if (stickyMember !== undefined) {
        return comRastroDoPublico(await loadMatchedOrFallback('sticky', stickyMember, input.stickyIntent, null));
      }
      return comRastroDoPublico(await resolveFallback('no_match', null));
    }

    /**
     * Os fatos do CRM do contato (#3917), lidos no TURNO e não dentro do
     * classificador, e UMA vez por turno:
     */
    let leituraDosFatos: Promise<LeituraDosFatosDoCrm> | null = null;
    const fatosDoTurno = (): Promise<LeituraDosFatosDoCrm> => {
      leituraDosFatos ??= (async () => {
        const leitura = await _carregarFatosDoCrm(db, input.tenantId, input.leadId);
        if (leitura.motivo !== null) {
          deps.log.warn('classificador: sem fatos do CRM — turno classifica só com o texto (#3917)', {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            contactId: input.leadId,
            motivo: leitura.motivo,
          });
        } else if (temFatosDoCrm(leitura.fatos)) {
          deps.log.info('classificador: fatos do CRM do contato no contexto (#3917)', {
            tenantId: input.tenantId,
            conversationId: input.conversationId,
            contactId: input.leadId,
            funis: leitura.fatos.funis.length,
            etapas: leitura.fatos.funis.reduce((total, f) => total + f.etapas.length, 0),
            etiquetas: leitura.fatos.etiquetas.length,
          });
        }
        return leitura;
      })();
      return leituraDosFatos;
    };

    // O Jev pergunta o mesmo (onda 2 do Jev, bloco 2.2): só a mensagem, sem o
    // contexto (R4) — o histórico do Jev espera a TypeSafe (DEC-012, escolha 2). …
    const recentMessages = contextoDoClassificador(input.recentMessages ?? [], router.contextMessageCount ?? CLASSIFIER_CONTEXT_MESSAGES);
    const jev = _consultarJev(
      db,
      {
        organizationId: input.tenantId,
        mensagem: input.signalBody === undefined ? input.signal : (input.signalBody ?? ''),
        membros: router.members,
        contactId: input.leadId,
        jobId: input.jobId,
        // Os MESMOS fatos da IA de sempre (#3917), sem segunda leitura:
        fatosDoCrmDoTurno: () => fatosDoTurno().then((l) => l.fatos),
      },
      deps.jev,
    );

    // Em comparação, a classificação da IA de sempre começa em paralelo com o Jev.
    // Sob demanda, só há esta chamada se o Jev não trouxer intenção confiável.
    const modo = await (jev.modo ?? Promise.resolve('comparacao'));
    const estadoLido = await jev.estado;
    const classificar = async () => {
      const leitura = await fatosDoTurno();
      return _classifyIntent(
        db, llmCfg,
        { tenantId: input.tenantId, leadId: input.leadId, jobId: input.jobId, router, signal: input.signal!, recentMessages, fatosDoCrm: leitura.fatos },
        { log: deps.log },
      );
    };
    // Decisão B (doc 89): o Jev só roteia sozinho onde a empresa tem a IA de
    // sempre, a reserva dele. Sem ela, vale a regra de hoje (R2):
    const independente = modo === 'sob_demanda' && estadoLido === 'decidindo' &&
      await (deps.temIaDeSempre ?? temIaDeSempre)(db, llmCfg, input.tenantId, router.classifierProvider);
    const comparacao = independente ? null : classificar();
    const escolhaIndependente = independente ? await jev.escolha : null;
    const jevConfiavel = vereditoConfiavelDoRoteador(router, escolhaIndependente?.veredito ?? null);
    const verdict = comparacao !== null ? await comparacao : jevConfiavel ? null : await classificar();

    // Decidindo, vale a escolha do Jev, e a IA de sempre é a reserva.
    const iaRespondeu = verdict !== null && verdict.falhou !== true;
    const estadoDoJev = independente ? 'decidindo' : iaRespondeu ? await jev.estado : null;
    const doJev = independente
      ? jevConfiavel ? escolhaIndependente : null
      : estadoDoJev === 'decidindo' ? await jev.escolha : null;
    const vereditoDoTurno = doJev?.veredito ?? verdict;
    // #4318: a passagem explícita entra na régua, e o turno confere o que ela
    // NÃO consegue conferir sozinha (a régua é pura):
    const semPassagem = destinoDoVeredito(router, stickyMember, input.stickyIntent, vereditoDoTurno);
    let destino = destinoDoVeredito(
      router, stickyMember, input.stickyIntent, vereditoDoTurno, input.passagemExplicita === true,
    );
    if (input.passagemExplicita === true && destino.outcome === 'sticky' && semPassagem.outcome === 'reclassified' && stickyMember !== undefined) {
      const configDoPassado = await _loadAgentById(db, input.tenantId, stickyMember.agentId);
      if (configDoPassado === null || configDoPassado.pausedAt) {
        destino = semPassagem;
        deps.log.warn('a passagem explícita não segura o agente: o destino não responde — vale o classificador (#4318)', {
          conversationId: input.conversationId,
          agentePassadoId: stickyMember.agentId,
          motivo: configDoPassado === null ? 'sem_versao_publicada' : 'pausado',
          intentDoClassificador: vereditoDoTurno?.intentName ?? null,
        });
      } else {
        deps.log.info('a passagem explícita segurou o agente contra a reclassificação (#4318)', {
          conversationId: input.conversationId,
          agentePassadoId: stickyMember.agentId,
          intentDaPassagem: input.stickyIntent,
          intentDoClassificador: vereditoDoTurno?.intentName ?? null,
          confidence: vereditoDoTurno?.confidence ?? null,
        });
      }
    }

    jev.observar({
      conversationId: input.conversationId,
      messageId: input.signalMessageId ?? null,
      rotuloDe: (v) => agenteDoDestino(router, destinoDoVeredito(router, stickyMember, input.stickyIntent, v)),
      // Sem resposta da IA não há par: a linha fica sem o lado dela, fora da concordância.
      vereditoDaIa: !independente && iaRespondeu ? verdict : null,
      decidiu: doJev !== null,
      // Decidindo, sem a escolha dele, valeu a da IA de sempre: é cobertura, e ela deixa rastro.
      aIaCobriu: estadoDoJev === 'decidindo' && doJev === null && iaRespondeu,
    });

    const resultado = await (destino.membro !== null
      ? loadMatchedOrFallback(destino.outcome, destino.membro, destino.intentName, destino.confidence)
      : resolveFallback(destino.outcome, destino.confidence));
    const motivoReserva = !independente || jevConfiavel ? null
      : escolhaIndependente === null ? 'falha_jev'
      : escolhaIndependente.veredito.intentName === null ? 'sem_intencao'
      : escolhaIndependente.veredito.confidence < router.minConfidence ? 'baixa_confianca'
      : 'intencao_invalida';
    await (deps.registrarDecisao ?? registrarDecisaoDoRoteador)(db, {
      organizationId: input.tenantId, routerId: router.id, conversationId: input.conversationId,
      messageId: input.signalMessageId ?? null, jobId: input.jobId,
      modo: independente ? 'jev_sob_demanda' : estadoLido === 'decidindo' ? 'jev_comparacao' : 'tradicional_comparacao',
      contextMessageCount: recentMessages.length,
      origem: independente ? doJev ? 'jev' : 'reserva' : doJev ? 'jev' : 'tradicional',
      motivoReserva,
      intentJev: escolhaIndependente?.veredito.intentName ?? doJev?.veredito.intentName ?? null,
      intentTradicional: verdict?.intentName ?? null,
      jev: escolhaIndependente ?? doJev,
      jevSolicitado: estadoLido !== 'desligada',
      chamouTradicional: comparacao !== null || !jevConfiavel,
      resultado,
      tempoTotalMs: Date.now() - inicioDoRoteamento,
    });
    return comRastroDoPublico(resultado);
  } catch (err) {
    // #3722 fatia 2: erro ao LER os fatos do contato para o público NÃO pode
    // cair no fluxo sem router nem no agente do número — isso escolheria um …
    if (err instanceof ErroDeLeituraDoPublico) throw err;
    deps.log.warn('resolve-turn-agent: erro inesperado no router — turno cai no fluxo sem router', {
      error: err instanceof Error ? err.message : String(err),
    });
    // Erro de identidade não pode abrir o atendimento genérico com ferramentas.
    if (!roteadorCarregado || temRegrasDeRemetente) throw err;
    // #3722: a escolha do número (com público) erra para FORA, como a leitura
    // de antes: engolir o erro aqui devolveria `config:
    const escolha = await agenteDoNumero();
    return {
      config: escolha.config,
      routerId: null, intentName: null, confidence: null, outcome: 'classifier_failed',
      ...(escolha.motivo === 'publico_barrou' ? { silencioPeloPublico: true } : {}),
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
  // O sticky da conversa e, com ele, a marca da PASSAGEM EXPLÍCITA (#4318):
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
  // signal = o texto EFETIVO do turno, composto pelo mesmo caminho do agente
  // (#617):
  const signal =
    signalRow !== null && (signalRow.body !== null || (signalRow.media_derived_text ?? '').trim() !== '')
      ? corpoDaMensagem(signalRow)
      : null;
  // O que o cliente DIGITOU, cru — o Jev recebe só isso (R4), nunca a transcrição.
  const signalBody = signalRow?.body ?? null;

  // Contexto curto pro CLASSIFICADOR (regra 2 abaixo desambigua resposta
  // curta em meio a fluxo) — nunca o histórico completo.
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
