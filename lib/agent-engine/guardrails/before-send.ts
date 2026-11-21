import { comercialExigeHumano, contemAssuntoComercialNaSaida, restricaoComercialBarra, trechoComercialNaSaida } from '@/lib/escalacao/assunto-comercial';
import { assertAgentOperationPg, type AgentOperationContext } from '@/lib/ai/agents/operation';
import { assertApprovedReplyPg, type ApprovedReplyContext } from '@/lib/ai/replies/delivery';
import { assertMeetingDeliveryPg, type MeetingDeliveryContext } from '@/lib/agenda/meet-delivery';
/**
 * Cadeia de guardrails `before_send` (F2-13; edge-contract §2, blueprint 5.2) — o
 * seam determinístico entre a decisão do modelo (tool `send_message`) e o canal. …
 */
import type pg from 'pg';
import type { ChannelSendResult } from '../channel-adapter';

import type { Logger } from '../obs/logger';
import { emitVetoActivity } from '@/lib/leads/veto-activity';
import type { Queryable } from '../queue/queue';
import { decidePacing } from '../pacing/engine';
import type { PacingState } from '../pacing/engine';
import type { PacingKnobs } from '../pacing/defaults';
import { loadChannelKnobs, loadPacingState, recordSend } from '../pacing/store';
import { decideSpinning } from '../spinning/engine';
import type { RecentCopy } from '../spinning/engine';
import { loadRecentCopies, loadSpinningKnobs, recordCopy } from '../spinning/store';
import type { SpinningKnobs } from '../spinning/defaults';
import { decidePromise } from './promise/engine';
import { loadPromiseTable } from './promise/table';
import type { PromiseTable } from './promise/table';
import { renderSemanticPromiseVeto } from './promise/semantic';
import type { PromiseClassification } from './promise/semantic';
import {
  bodyContainsDisclosure,
  countPriorAcceptedSends,
  loadDisclosureTemplate,
  prependDisclosure,
} from './disclosure/template';
import type { DisclosureMode } from './disclosure/template';
import { escalateLgpdVeto, isLegalBasisValid } from './lgpd/legal-basis';
import type { LgpdInput } from './lgpd/legal-basis';
import { detectHumanHandoffPromise, detectHumanPromise } from './human-promise';
import { detectarPromessaDeRetornoDoAssistente } from './retorno-do-assistente';
import { detectarAfirmacaoDeRegistro } from './registro-sem-efeito';
import type { EfeitoDasEscrituras, LeituraDoEfeito } from '@/lib/ai/runtime/efeito-das-escritas';
import { detectarVazamentoInterno, renderVetoDeVazamento } from './vazamento-interno';
import { detectarAfirmacaoClinica, renderVetoDeAfirmacaoClinica } from './afirmacao-clinica';
// Teto de respostas automáticas por CONVERSA (#4590). Mora em `agent/` porque a
// conta é por atendimento, não por número: pacing e spinning já medem o número.
import {
  CODIGO_DO_TETO_DE_RESPOSTAS,
  carregarRespostasDaConversa,
  tetoDeRespostasGate,
} from '../agent/teto-de-respostas';
import type { RespostasDaConversa, TetoDeRespostasArmado } from '../agent/teto-de-respostas';
// Módulo PURO de propósito (`capabilities`, não `index`): o seam não arrasta o
// adapter — e com ele o cliente HTTP do canal — para dentro do worker.
import { capabilitiesOf, DEFAULT_CHANNEL_PROVIDER } from '@/lib/channels/capabilities';
import { isWindowOpen } from './messaging-window';
import type { ChannelProvider } from '@/lib/channels/capabilities';
import { aplicarAjustesDeEstilo, lerAjustesDeEstiloDaOrg } from './ajustes-de-estilo-da-org';
import type { AjusteDeEstilo, LeituraDosAjustes } from './ajustes-de-estilo-da-org';
import { renderVetoDeAfirmacao, type ConferenciaDeFato } from './factual-claim';
// A régua de contato interno (#2353) na forma SQL — o `stop` deste arquivo é o
// segundo caminho de envio que não passa pelo gate de elegibilidade, e é ele que …
import { sqlContatoInterno } from '@/lib/contacts/tags-internas';
import { avaliarHorarios, type HorariosDaAgenda } from './horario-da-agenda';
import { concessoesSemLastro, renderVetoDeConcessaoSemLastro, type LastroComercial } from './lastro-comercial';

/** O que os gates enxergam — carregado UMA vez sob o lock, por tentativa de envio. */
export interface GateContext {
  now: Date;
  /** corpo candidato (para o gate de spinning). */
  body: string;
  /**
   * STOP irrevogável: `contacts.is_blocked` OR `contacts.force_human`, lidos DIRETO da
   * fonte (mesmo banco pós-fusão — não existe mais cache) SOB o lock desta tentativa …
   */
  optedOut: boolean;
  /** POR QUE o `stop` vale, quando `optedOut` é true por leitura da FONTE (#2353): */
  motivoDoStop?: MotivoDoStop;
  /**
   * Canal desta tentativa. Nenhum gate pergunta QUEM é o provider (invariante 1
   * de `docs/doctrine/restricao-de-canal.md`) — só o entrega a `capabilitiesOf` …
   */
  provider: ChannelProvider;
  /**
   * Insumo da janela de 24h. Guardamos o CARIMBO, não o veredito: a janela é
   * derivada (ver `messaging-window.ts`), e passar um booleano já decidido faria o …
   */
  messagingWindow?: {
    /** `conversations.last_inbound_at`. `null` = contato nunca escreveu. */
    lastInboundAt: Date | null;
    /**
     * Esta tentativa é um TEMPLATE aprovado? Fora da janela, template é
     * exatamente o que a plataforma permite — então o gate passa.
     */
    isTemplate?: boolean;
  };
  pacing: {
    knobs: PacingKnobs;
    state: PacingState;
    crmDailyLimit: number | null;
    rng?: () => number;
    /** Este envio é RESPOSTA a uma mensagem recebida, ou disparo/retomada? */
    resposta?: boolean;
  };
  spinning: {
    knobs: SpinningKnobs;
    window: RecentCopy[];
  };
  /**
   * Teto de respostas automáticas por CONVERSA numa janela (#4590) — o único
   * gate que conta QUANTAS respostas este atendimento já recebeu.
   */
  tetoDeRespostas?: RespostasDaConversa;
  /**
   * Tabela de preços/promessas versionada da org (F4-01), carregada por ponteiro
   * sob o lock. null = org não fiscaliza promessa (gate no-op).
   */
  promise: {
    table: PromiseTable | null;
    versionId?: string;
  };
  /**
   * Resultado da camada SEMÂNTICA de promessa (F4-02), classificado ASSÍNCRONO na carga do
   * ctx (sob o lock) via camada de modelo agnóstica — o complemento da camada determinística …
   */
  semanticPromise: PromiseClassification | null;
  /**
   * Disclosure "assistente virtual" (F4-05; blueprint 5.7) — carregado por ponteiro sob o
   * lock. `template` null = org não configurou disclosure (gate no-op).
   */
  disclosure: {
    template: string | null;
    versionId?: string;
    isFirstOutbound: boolean;
    mode: DisclosureMode;
  };
  /**
   * Conformidade LGPD (F4-09) lida do CRM no turno (get_lead_context) — fonte da verdade,
   * nunca do body. null = não injetado (gate no-op; testes que não exercitam LGPD).
   */
  lgpd: (LgpdInput & { isFirstOutbound: boolean }) | null;
  /**
   * Guardrail anti-alucinação de casos humanos (spec 15 §10.2, Wave 4) — a invariante
   * sagrada é: o lead NUNCA recebe promessa-de-humano sem um caso aberto.
   */
  casesEnabled: boolean;
  hasOpenCase: boolean;
  openedCaseThisTurn: boolean;
  /** Nome(s) próprio(s) que o PROMPT do tenant usa para a retaguarda humana (ex.: */
  humanPromiseExtraTargets?: readonly string[];
  /** Arma o `internalVocabularyGate` (vazamento de vocabulário interno ao cliente). */
  factualClaim?: ConferenciaDeFato | null;
  internalVocabularyEnforced?: boolean;
  /**
   * Arma o `clinicalClaimGate` (diagnóstico, prescrição, promessa de resultado,
   * afirmação de câncer — `./afirmacao-clinica.ts`).
   */
  clinicalClaimEnforced?: boolean;
  /**
   * Restrição comercial da organização (#2877). Resolvida em `runBeforeSend` — ver
   * `RunBeforeSendArgs.enforceCommercialRestriction` —, nunca um default calado.
   */
  commercialRestrictionEnforced?: boolean;
  /**
   * Arma o `spinningGate`. **Ausente = ARMADO** — a direção segura aqui é a
   * oposta do `internalVocabularyEnforced` logo acima, e a assimetria é …
   */
  spinningEnforced?: boolean;
  /**
   * Arma o `agendaStallGate`. Ausente = no-op — mesma direção segura de
   * `internalVocabularyEnforced` (caller que não conhece o campo não arma nada).
   */
  agenda?: { active: boolean; ferramentas: readonly string[]; toolCalledThisTurn: boolean };
  /**
   * Arma o `horarioDaAgendaGate`: o que as tools de agenda DEVOLVERAM neste turno (não só
   * se foram chamadas). Ausente = no-op. Ver `horario-da-agenda.ts`.
   */
  horariosDaAgenda?: HorariosDaAgenda;
  /**
   * Retorno marcado pelo próprio assistente, para o `casePromiseGate` (#1873). Ausente =
   * nenhum alívio: o gate exige caso como sempre, e o veto não cita follow-up.
   */
  followup?: { disponivel: boolean; agendadoNesteTurno: boolean };
  /**
   * Arma o `registroSemEfeitoGate` (#3333). Ausente = no-op — mesma direção segura de
   * `internalVocabularyEnforced` e `agenda` (caller que não conhece o campo não arma nada).
   */
  registro?: { active: boolean; ferramentas: readonly string[]; efeitos: EfeitoDasEscrituras };
  /**
   * Arma o `concessaoSemLastroGate`: quais valores a EMPRESA escreveu e quais só o CLIENTE
   * trouxe (`./lastro-comercial.ts`). Ausente = DESARMADO.
   */
  lastroComercial?: LastroComercial;
}

/**
 * Veredito de UM gate. `waitMs` (só no pacing) é o throttle a respeitar antes do
 * envio. `detail` (só em veto, ex.:
 */
export type GateVerdict =
  // `amendBody` (só o disclosureGate F4-05 o usa hoje): o gate PASSA mas pede que o corpo a
  // enviar seja reescrito (disclosure prependado).
  | {
      pass: true;
      waitMs?: number;
      amendBody?: string;
      skipped?: 'not_applicable' | 'sandbox_send_embargo' | 'nao_conferido';
    }
  | {
      pass: false;
      code: string;
      reason: string;
      nextAllowedAt?: Date;
      detail?: Record<string, string | number>;
    };

export interface Gate {
  readonly name: string;
  evaluate(ctx: GateContext): GateVerdict;
}

/**
 * POR QUE o gate `stop` veta. Duas causas, UM gate: a trava de opt-out/bloqueio
 * (`contato_bloqueado`, o motivo histórico) e a etiqueta de contato interno …
 */
export type MotivoDoStop = 'contato_bloqueado' | 'contato_interno' | 'atendimento_com_humano';

/**
 * Os códigos de veto que mandam PARAR, não reescrever: o gate `stop` (regra dura nº 2), o
 * `lgpd` e o `teto_de_respostas` (#4590).
 */
export const VETOS_IRREVOGAVEIS: ReadonlySet<string> = new Set<
  MotivoDoStop | 'lgpd_anonymized' | 'lgpd_missing_legal_basis' | typeof CODIGO_DO_TETO_DE_RESPOSTAS
>([
  'contato_bloqueado',
  'contato_interno',
  'atendimento_com_humano',
  'lgpd_anonymized',
  'lgpd_missing_legal_basis',
  CODIGO_DO_TETO_DE_RESPOSTAS,
]);

/** Gate 1 — STOP/opt-out/força-humano: veto IRREVOGÁVEL (regra dura nº 2), 1ª linha. */
const stopGate: Gate = {
  name: 'stop',
  evaluate: (ctx) =>
    ctx.optedOut
      ? ctx.motivoDoStop === 'contato_interno'
        ? {
            pass: false,
            code: 'contato_interno',
            reason:
              "this contact is INTERNAL (it has a tag from the organization's internal contacts list) — it doesn't get automated support, as in a conversation under \"Take over\"; end the turn without trying again.",
          }
        : ctx.motivoDoStop === 'atendimento_com_humano'
        ? {
            // #3310: a conversa foi passada para a EQUIPE. O cliente não pediu
            // para sair — chamar isto de opt-out faz quem atende tratar um …
            pass: false,
            code: 'atendimento_com_humano',
            reason:
              "automated support is paused because the conversation was handed to the team (human handoff/manual routing) — the contact did NOT ask to opt out; the AI replies again with \"Return to automation\".",
          }
        : {
            pass: false,
            code: 'contato_bloqueado',
            reason:
              "the lead chose to leave support (irrevocable block/opt-out) — it's not possible to send them anything; end the turn without trying again.",
          }
      : { pass: true },
};

/**
 * Gate LGPD (F4-09; edge-contract §5 achado 5.6) — veto de conformidade HARD, agrupado com o
 * stop entre os vetos IRREVOGÁVEIS de negócio, ANTES do anti-ban (posição 2 de …
 */
export const lgpdGate: Gate = {
  name: 'lgpd',
  evaluate: (ctx) => {
    const lgpd = ctx.lgpd;
    if (lgpd === null) return { pass: true };
    if (lgpd.isAnonymized) {
      return {
        pass: false,
        code: 'lgpd_anonymized',
        reason:
          "this contact is anonymized in the CRM (LGPD) — sending them any message is forbidden; end the turn without trying again.",
      };
    }
    if (lgpd.isProspecting && lgpd.isFirstOutbound && !isLegalBasisValid(lgpd.legalBasis)) {
      return {
        pass: false,
        code: 'lgpd_missing_legal_basis',
        reason:
          "there's no valid legal basis (LGPD) for the first prospecting contact with this lead (consent, or legitimate interest with a recorded LIA); the outreach can't start — end the turn, the sales team will sort out the legal basis in the CRM.",
      };
    }
    return { pass: true };
  },
};

/**
 * Gate de promessa (F4-01) — validação determinística de preço/desconto/parcelamento
 * candidato contra a tabela versionada da org;
 */
export const promiseGate: Gate = {
  name: 'promise',
  evaluate: (ctx) => {
    if (ctx.promise.table === null) return { pass: true };
    const decision = decidePromise({ candidate: ctx.body, table: ctx.promise.table });
    return decision.allow
      ? { pass: true }
      : {
          pass: false,
          code: decision.code ?? 'promise_out_of_table',
          reason: decision.reason ?? '',
          ...(decision.detail !== undefined ? { detail: decision.detail } : {}),
        };
  },
};

/**
 * Gate 5.5 — condição comercial sem lastro: valor ou termo de concessão afirmado como
 * condição que só aparece do lado do cliente (`./lastro-comercial.ts`).
 */
export const concessaoSemLastroGate: Gate = {
  name: 'concessao_sem_lastro',
  evaluate: (ctx) => {
    if (ctx.lastroComercial === undefined) return { pass: true };
    const achados = concessoesSemLastro(ctx.body, ctx.lastroComercial);
    return achados.length === 0
      ? { pass: true }
      : {
          pass: false,
          code: 'concessao_sem_lastro',
          reason: renderVetoDeConcessaoSemLastro(achados),
          // Só os átomos (tipo, moeda, número, nome do termo), nunca o corpo — sem PII.
          detail: { sem_lastro: achados.join(',') },
        };
  },
};

/**
 * Gate semântico de promessa (F4-02) — lê o veredito do classificador binário barato
 * (rodado async na carga do ctx, DEPOIS da camada determinística `promiseGate`) e veta …
 */
export const semanticPromiseGate: Gate = {
  name: 'semantic_promise',
  evaluate: (ctx) => {
    if (ctx.semanticPromise === null || !ctx.semanticPromise.isPromise) return { pass: true };
    return {
      pass: false,
      code: 'promise_semantic',
      reason: renderSemanticPromiseVeto(ctx.semanticPromise.suspectPhrase),
      // detail é LOGADO: só o rótulo da camada, nunca a frase (trecho da candidata — sem PII).
      detail: { promise_layer: 'semantic' },
    };
  },
};

/**
 * Gate anti-alucinação de casos humanos (spec 15 §10.2, Wave 4) — a garantia DURA da
 * invariante "o lead nunca recebe promessa-de-humano sem caso aberto".
 */
export const casePromiseGate: Gate = {
  name: 'case_promise',
  evaluate: (ctx) => {
    const lexicoHumano = detectHumanPromise(ctx.body, ctx.humanPromiseExtraTargets);
    // #3725: o léxico de humano tem DUAS famílias, e só uma pede caso humano. A de
    // AÇÃO ("já encaminhei para a equipe") envolve alguém agora;
    const handoffExplicito = lexicoHumano
      ? detectHumanHandoffPromise(ctx.body, ctx.humanPromiseExtraTargets)
      : false;
    const soRetornoDeHumano = lexicoHumano && !handoffExplicito;
    // (#2916, resíduo) A guarda de casos abaixo existe porque promessa de HUMANO
    // precisa de caso aberto como destino. A promessa de retorno não:
    if (ctx.followup !== undefined) {
      const retornoDoAssistente =
        !handoffExplicito &&
        (detectarPromessaDeRetornoDoAssistente(ctx.body) ||
          ctx.semanticPromise?.retornoSoDoAssistente === true ||
          // #3816: "nossa equipe vai te responder" é promessa de RETOMADA feita por
          // quem atende, e o destino dela também é o retorno agendado.
          soRetornoDeHumano);
      if (retornoDoAssistente) {
        if (ctx.followup.agendadoNesteTurno === true) return { pass: true };
        // Casos ligados continuam no caminho de baixo (código e fail-safe de caso
        // aberto intactos); só o caminho sem casos usa o veto próprio.
        if (!ctx.casesEnabled) {
          return {
            pass: false,
            code: 'followup_promise_without_followup',
            reason:
              ctx.followup.disponivel === true
                ? "You promised to talk to the customer again, but didn't leave the follow-up booked. Call the schedule_followup tool (scheduling the follow-up) before confirming — or rephrase the message without promising a follow-up."
                : "You promised to talk to the customer again, but this agent doesn't have the follow-up tool. Rephrase the message without promising to get back.",
          };
        }
      }
    }
    if (!ctx.casesEnabled) return { pass: true };
    if (ctx.hasOpenCase || ctx.openedCaseThisTurn) return { pass: true };
    // Lê TRÊS sinais, em OU — e o OU é o ponto. Exigir todos faria o conserto
    // não consertar nada:
    const lexico = lexicoHumano;
    const semantico = ctx.semanticPromise?.prometeuRetornoHumano === true;
    const retornoLexico = detectarPromessaDeRetornoDoAssistente(ctx.body);
    if (!lexico && !semantico && !retornoLexico) return { pass: true };
    // #1873, opção (a): o follow-up agendado é destino SÓ para a promessa do próprio
    // assistente ("te retorno amanhã de manhã", "retomamos daqui a duas horas").
    const promessaDoAssistente =
      !lexico && (ctx.semanticPromise?.retornoSoDoAssistente === true || retornoLexico);
    // #3725/#3816: `handoffExplicito` e `soRetornoDeHumano` vêm calculados do TOPO do
    // gate (a mesma conta para os dois ramos — ver o comentário da família, acima).
    if (
      (promessaDoAssistente || soRetornoDeHumano) &&
      ctx.followup?.agendadoNesteTurno === true
    ) {
      // #3816: o retorno JÁ AGENDADO é destino aceito também para a família de
      // retorno do léxico humano.
      return { pass: true };
    }
    return {
      pass: false,
      code: 'case_promise_without_case',
      reason:
        (promessaDoAssistente || soRetornoDeHumano) && ctx.followup?.disponivel === true
          ? "You promised to talk to the customer again, but didn't leave the follow-up booked. Call the schedule_followup tool (scheduling the follow-up) OR open_human_case (describing what's needed) OR rephrase the message without promising a follow-up."
          : soRetornoDeHumano
            ? "You promised the team would reply later, but didn't leave the follow-up booked. Rephrase the message without promising a follow-up (there's no schedulable follow-up this turn) OR call the open_human_case tool if the conversation really needs a person now."
            : "You promised to involve a human but didn't open a case. Call the open_human_case tool (describing what's needed) OR rephrase the message without promising a human.",
    };
  },
};

/**
 * Gate de VAZAMENTO DE VOCABULÁRIO INTERNO (`docs/doctrine/separacao-fala-e-operacao.md`)
 * — barra a mensagem ao cliente final que carrega nome de ferramenta, tabela/coluna …
 */
export const internalVocabularyGate: Gate = {
  name: 'internal_vocabulary',
  evaluate: (ctx) => {
    if (ctx.internalVocabularyEnforced !== true) return { pass: true };
    const achado = detectarVazamentoInterno(ctx.body);
    if (!achado.achou) return { pass: true };
    return {
      pass: false,
      code: 'internal_vocabulary_leak',
      reason: renderVetoDeVazamento(achado.termos),
      // detail é LOGADO e persistido: contagem + CATEGORIAS (rótulos nossos, fechados),
      // nunca os termos — termo casado é trecho da candidata, e um snake_case pode ter …
      detail: { leaked_count: achado.termos.length, leaked_kinds: achado.categorias.join(',') },
    };
  },
};

/**
 * Gate de AFIRMAÇÃO CLÍNICA — barra a mensagem em que o assistente diz o que a pessoa
 * tem, indica remédio ou dose, garante resultado ou afirma que uma lesão é câncer.
 */
export const clinicalClaimGate: Gate = {
  name: 'clinical_claim',
  evaluate: (ctx) => {
    if (ctx.clinicalClaimEnforced !== true) return { pass: true };
    const achado = detectarAfirmacaoClinica(ctx.body);
    if (!achado.achou) return { pass: true };
    return {
      pass: false,
      code: 'clinical_claim',
      reason: renderVetoDeAfirmacaoClinica(achado.categorias),
      // detail é LOGADO e persistido: só as CATEGORIAS (rótulos nossos, fechados),
      // nunca o trecho — a frase barrada pode conter o nome da doença do paciente.
      detail: { clinical_kinds: achado.categorias.join(',') },
    };
  },
};

/** Valores e negociação são exclusivos da equipe quando a organização assim determina. */
export const commercialRestrictionGate: Gate = {
  name: 'commercial_restriction',
  evaluate: (ctx) => {
    if (ctx.commercialRestrictionEnforced !== true || !contemAssuntoComercialNaSaida(ctx.body))
      return { pass: true };
    return { pass: false, code: 'commercial_requires_human',
      reason: 'Amounts and negotiation require human support; don\'t send this reply.',
      detail: { restricted_kind: 'commercial' } };
  },
};

/**
 * Padrão determinístico de "prometi verificar/confirmar agenda sem checar" — verbo de
 * intenção (vou/estou/iremos) + verbo de checagem (verificar/confirmar/consultar) perto …
 */
const AGENDA_STALL_PATTERN =
  /\b(vou|estou|iremos|vamos)\b[^.!?\n]{0,10}\b(verificando|verificar|confirmando|confirmar|consultando|consultar|organizando|organizar)\b(?:[^.!?\n]{0,80}\b(?:hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b|\s+(?:[oa]s?\s+)?(?:meu\s+|minha\s+|seu\s+|sua\s+|nosso\s+|nossa\s+|teu\s+|tua\s+)?(?:atendimento|consulta|sess[aã]?o)\b)/i;

/**
 * A janela de 10 chars entre "vou" e o verbo de checagem não alcança a
 * construção medida "vou chamar a responsável pra ver os horários":
 */
const PRONOME_DO_CLIENTE = String.raw`\b(?:voce|vc|ce|tu)\b`;
const AGENDA_STALL_VER_PATTERN = new RegExp(
  String.raw`\b(vou|estou|iremos|vamos)\b(?:(?!${PRONOME_DO_CLIENTE})[^.!?\n]){0,50}` +
    String.raw`(?<!\ba )\bver\b(?!\s*[:;,])(?:(?!${PRONOME_DO_CLIENTE})[^.!?\n]){0,25}` +
    String.raw`\b(hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b`,
  'i',
);

/** Padrão irmão do `AGENDA_STALL_PATTERN`, mas para a outra metade do mesmo defeito: */
const AGENDA_CONFIRMED_PATTERN =
  /\b(agendamento|hor[aá]rio|encaixe|vaga|visita)\b[^.!?\n]{0,30}\b(esta|está|ficou|fica|segue)\b[^.!?\n]{0,20}\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b/i;

/**
 * A MESMA afirmação consumada com o particípio ABRENDO a frase — a ordem invertida do
 * `AGENDA_CONFIRMED_PATTERN` acima ("Confirmado:
 */
const AGENDA_CONFIRMADO_INVERTIDO_PATTERN = new RegExp(
  String.raw`\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b` +
    // dia na mesma frase (data numérica OU dia da semana) — lookahead, porque a ordem
    // entre dia e hora varia ("dia 29/10 às 9h" vs "a 9h ... na quinta, dia 29/10").
    String.raw`(?=[^.!?\n]{0,80}\b(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|amanh[ãa]|hoje|dia\s+\d{1,2}\s*[/\-]\s*\d{1,2})\b)` +
    // e a hora, dentro da mesma janela de 80 chars da frase.
    String.raw`[^.!?\n]{0,80}?\b\d{1,2}(?::\d{2}|h\b)`,
  'i',
);

/**
 * `\b` do JS é ASCII-only ("word char" = `[A-Za-z0-9_]`): `á` não conta como letra
 * pra ele.
 */
function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/**
 * O corpo promete VERIFICAR a agenda ("vou verificar os horários e já te aviso")?
 * É a metade "enrolação" do `agendaStallGate`, exportada para a trava da parada …
 */
export function anunciaVerificacaoDeAgenda(body: string): boolean {
  const b = semAcento(body);
  return AGENDA_STALL_PATTERN.test(b) || AGENDA_STALL_VER_PATTERN.test(b);
}

/**
 * Nomes de ferramenta como o modelo os lê num texto de ensino: "`a`", "`a` ou `b`",
 * "`a`, `b` ou `c`".
 */
export function nomesDasFerramentas(nomes: readonly string[]): string {
  const marcados = nomes.map((n) => `\`${n}\``);
  if (marcados.length <= 1) return marcados.join('');
  return `${marcados.slice(0, -1).join(', ')} ou ${marcados[marcados.length - 1]}`;
}

/**
 * Gate de AGENDA SEM CHECAR — a garantia DURA de que "vou verificar/confirmar horário" (ou
 * "está confirmado/agendado") só sai depois de a ferramenta (`crm_find_free_slots`/ …
 */
export const agendaStallGate: Gate = {
  name: 'agenda_stall',
  evaluate: (ctx) => {
    if (ctx.agenda === undefined || !ctx.agenda.active) return { pass: true };
    if (ctx.agenda.toolCalledThisTurn) return { pass: true };
    const bodySemAcento = semAcento(ctx.body);
    const stall = anunciaVerificacaoDeAgenda(ctx.body);
    const confirmedSemChecar =
      AGENDA_CONFIRMED_PATTERN.test(bodySemAcento) ||
      AGENDA_CONFIRMADO_INVERTIDO_PATTERN.test(bodySemAcento);
    if (!stall && !confirmedSemChecar) return { pass: true };
    return {
      pass: false,
      code: 'agenda_stall_sem_ferramenta',
      // O veto nomeia as ferramentas de agenda que ESTE agente tem, e só elas.
      reason: (() => {
        const ferramentas =
          ctx.agenda.ferramentas.length > 0
            ? nomesDasFerramentas(ctx.agenda.ferramentas)
            : 'a ferramenta de agenda';
        return confirmedSemChecar
          ? `You claimed a time is confirmed/booked without having called ${ferramentas} THIS turn. Never say it's confirmed without the tool having actually recorded it — call the tool and reply based on its result.`
          : `You promised to check/confirm a time without having called ${ferramentas} THIS turn. Call the tool now and reply based on its result — don't repeat the promise without checking.`;
      })(),
    };
  },
};

/**
 * Gate de HORÁRIO SEM FONTE — todo dia+horário escrito ao cliente veio da agenda neste
 * turno, e "está agendada" só sai depois de a marcação gravar.
 */
export const horarioDaAgendaGate: Gate = {
  name: 'horario_da_agenda',
  evaluate: (ctx) => {
    const v = avaliarHorarios(ctx.body, ctx.now, ctx.horariosDaAgenda);
    return v.pass ? { pass: true } : { pass: false, code: v.code, reason: v.reason };
  },
};

/**
 * Gate 6.95 — REGISTRO AFIRMADO SEM EFEITO (#3333): sem nenhum efeito confirmado
 * da ferramenta neste turno, a afirmação correspondente é recusada.
 */
export const registroSemEfeitoGate: Gate = {
  name: 'registro_sem_efeito',
  evaluate: (ctx) => {
    const registro = ctx.registro;
    if (registro === undefined || !registro.active || registro.ferramentas.length === 0) {
      return { pass: true };
    }
    if (!detectarAfirmacaoDeRegistro(ctx.body)) return { pass: true };
    // O PREDICADO ÚNICO. Uma pergunta para TODA a família: basta uma escrita de registro ter
    // produzido efeito para a fala ter lastro.
    if (registro.ferramentas.some((f) => registro.efeitos.produziuEfeito(f))) return { pass: true };
    const desfechos = registro.ferramentas.map((f) => registro.efeitos.desfechoDe(f));
    // A pior leitura vence: um erro posterior não apaga um efeito (o predicado é monotônico),
    // mas uma INCERTEZA em qualquer membro da família impede afirmar sucesso.
    const desfecho: LeituraDoEfeito = desfechos.includes('incerto')
      ? 'incerto'
      : desfechos.includes('falhou')
        ? 'falhou'
        : 'nao_tentada';
    return {
      pass: false,
      code: 'registro_afirmado_sem_efeito',
      reason: renderVetoDeRegistroSemEfeito(desfecho, nomesDasFerramentas(registro.ferramentas)),
      // Rótulo, nunca o corpo (sem PII) — o trace e o log leem daqui.
      detail: { desfecho },
    };
  },
};

/**
 * O erro de ensino do `registroSemEfeitoGate` — o texto que o MODELO lê na mensagem da
 * cadeia. Ele sempre oferece as duas saídas honestas:
 */
function renderVetoDeRegistroSemEfeito(desfecho: LeituraDoEfeito, ferramentas: string): string {
  const caminhoHonesto =
    "Tell the customer what's true — the interest is NOT recorded yet — and call the tool now, replying based on its result. If you can't record it, say you'll pass it to the team instead of claiming it's done.";
  if (desfecho === 'incerto') {
    return (
      `You said the interest was recorded, but ${ferramentas} had NO confirmed outcome this turn: it's not known whether it saved. Don't claim success or repeat the write — ask the team to check and tell the customer you'll confirm.`
    );
  }
  if (desfecho === 'falhou') {
    return (
      `You claimed the interest was recorded, but ${ferramentas} FAILED this turn (refusal or error), so the record doesn't exist. ${caminhoHonesto}`
    );
  }
  return (
    `You claimed you recorded the interest without having called ${ferramentas} THIS turn. ${caminhoHonesto}`
  );
}

/**
 * Gate de disclosure (F4-05; blueprint 5.7) — garante que a PRIMEIRA mensagem outbound a um
 * lead novo se apresenta como assistente virtual (template versionado por org).
 */
export const disclosureGate: Gate = {
  name: 'disclosure',
  evaluate: (ctx) => {
    const template = ctx.disclosure.template;
    if (template === null || !ctx.disclosure.isFirstOutbound) return { pass: true };
    if (bodyContainsDisclosure(ctx.body, template)) return { pass: true };
    if (ctx.disclosure.mode === 'inject') {
      return { pass: true, amendBody: prependDisclosure(ctx.body, template) };
    }
    return {
      pass: false,
      code: 'disclosure_required',
      reason:
        `the first message to a new lead must introduce itself as a virtual assistant before anything else; include at the start: "${template.trim()}"`,
    };
  },
};

/** Gate 2 — anti-ban: janela/warm-up/cap vetam; throttle vira `waitMs` (espera, não veto). */
export const pacingGate: Gate = {
  name: 'pacing',
  evaluate: (ctx) => {
    const { banRisk } = capabilitiesOf(ctx.provider);
    const decision = decidePacing({
      now: ctx.now,
      knobs: ctx.pacing.knobs,
      state: ctx.pacing.state,
      crmDailyLimit: ctx.pacing.crmDailyLimit,
      banRisk,
      resposta: ctx.pacing.resposta,
      rng: ctx.pacing.rng,
    });
    if (!decision.allow) {
      return {
        pass: false,
        code: decision.code,
        reason: decision.reason,
        nextAllowedAt: decision.nextAllowedAt,
      };
    }
    return banRisk
      ? { pass: true, waitMs: decision.waitMs }
      : { pass: true, waitMs: decision.waitMs, skipped: 'not_applicable' };
  },
};

/** Gate 3 — spinning: template idêntico em massa na janela do número → veto ("varie"). */
/** Gate 3.5 — janela de atendimento. **Irmão do anti-ban, com física invertida.** */
export const messagingWindowGate: Gate = {
  name: 'messaging_window',
  evaluate: (ctx) => {
    const caps = capabilitiesOf(ctx.provider);
    // Canal que fala livre a qualquer hora não tem janela. `skipped`, nunca `pass`
    // silencioso:
    if (caps.freeformOutsideWindow) return { pass: true, skipped: 'not_applicable' };

    // Template é a saída legítima fora da janela — é o que a `reason` do veto
    // manda usar. Vetá-lo aqui fecharia a única porta que este gate abre.
    if (ctx.messagingWindow?.isTemplate === true) return { pass: true };

    if (isWindowOpen(ctx.now, ctx.messagingWindow?.lastInboundAt ?? null)) return { pass: true };

    return {
      pass: false,
      code: 'messaging_window_closed',
      reason:
        "the 24-hour window with this contact closed; the channel will refuse free text. Use an approved template (send_template tool) or end the turn without sending.",
    };
  },
};

const spinningGate: Gate = {
  name: 'spinning',
  evaluate: (ctx) => {
    // Desarmado explicitamente: `skipped`, nunca `pass` silencioso — a diferença
    // entre "não vetou" e "nem chegou a olhar" é esta linha no trace (a mesma …
    if (ctx.spinningEnforced === false) return { pass: true, skipped: 'not_applicable' };
    const decision = decideSpinning({
      candidate: ctx.body,
      window: ctx.spinning.window,
      knobs: ctx.spinning.knobs,
    });
    return decision.allow
      ? { pass: true }
      : {
          pass: false,
          code: decision.code,
          reason: decision.reason,
          // #4428: a CONTAGEM de repetições vai junto no trace. O veto já sabia
          // (`matchCount`);
          detail: { matchCount: decision.matchCount },
        };
  },
};

/**
 * VERSÃO da ordem da cadeia (F4-08, acceptance 2). Toda mudança na ordem/composição de
 * `BEFORE_SEND_GATES` EXIGE bumpar esta versão, porque a ordem é contrato e não detalhe …
 */
// v10: restrição comercial explícita da organização, antes de qualquer emenda do corpo.
// v11 (#3333):
export const BEFORE_SEND_CHAIN_VERSION = 14;

/**
 * Gate 6.3 — CONFERÊNCIA DE FATO (#2231): a afirmação de FATO da resposta
 * ("abrimos às 8h", "check-in às 12h", "temos piscina") conferida contra a …
 */
export const factualClaimGate: Gate = {
  name: 'factual_claim',
  evaluate: (ctx) => {
    const conferencia = ctx.factualClaim;
    if (conferencia === null || conferencia === undefined) return { pass: true };
    if (conferencia.veredito === 'nao_conferido') return { pass: true, skipped: 'nao_conferido' };
    if (conferencia.estado !== 'decidindo') return { pass: true };
    if (conferencia.veredito === 'passa') return { pass: true };
    return {
      pass: false,
      code: conferencia.veredito === 'contradiz' ? 'factual_claim_contradicted' : 'factual_claim_unsupported',
      // SÓ para o erro de ensino devolvido ao MODELO. Log e trace levam rótulo.
      reason: renderVetoDeAfirmacao(conferencia.veredito, conferencia.frase),
      detail: { veredito: conferencia.veredito, frases: conferencia.quantidadeDeFrases },
    };
  },
};

/**
 * Ordem FINAL da cadeia (F4-08/F4-09; edge-contract §before_send / blueprint órgão 5) — DADO
 * declarativo iterado pelo runner (acceptance 2). Constante de código de propósito:
 */
export const BEFORE_SEND_GATES: readonly Gate[] = [
  stopGate,
  lgpdGate,
  pacingGate,
  messagingWindowGate,
  tetoDeRespostasGate,
  spinningGate,
  promiseGate,
  concessaoSemLastroGate,
  semanticPromiseGate,
  factualClaimGate,
  casePromiseGate,
  internalVocabularyGate,
  clinicalClaimGate,
  commercialRestrictionGate,
  agendaStallGate,
  horarioDaAgendaGate,
  registroSemEfeitoGate,
  disclosureGate,
];

/** Uma linha do trace de auditoria — um registro por gate avaliado na tentativa. */
export interface GateTraceEntry {
  gate: string;
  verdict: 'pass' | 'veto' | 'skipped';
  code?: string;
  /** só em veto com valores estruturados (promise): detectado vs permitido — sem PII. */
  detail?: Record<string, string | number>;
}

export type BeforeSendResult =
  | { status: 'sent'; outcome: ChannelSendResult; trace: GateTraceEntry[] }
  | {
      status: 'vetoed';
      gate: string;
      code: string;
      /** erro instrutivo pt-br que volta ao modelo (o quê foi vetado + o que fazer). */
      message: string;
      nextAllowedAt?: Date;
      trace: GateTraceEntry[];
    };

export interface RunBeforeSendArgs {
  agentOperation?: AgentOperationContext;
  approvedReply?: ApprovedReplyContext;
  /** Contexto interno do único comando Meet; a origem é relida, nunca um booleano de bypass. */
  meetingDelivery?: MeetingDeliveryContext;
  pool: pg.Pool;
  log: Logger;
  tenantId: string;
  leadId: string;
  /**
   * Esta tentativa é um template aprovado? Chega até `ctx.messagingWindow.isTemplate`,
   * e SÓ o gate de janela o consulta — todos os demais continuam valendo.
   */
  isTemplate?: boolean;
  /**
   * RUN a que a tentativa pertence (job_queue.id) — chave de export da auditoria
   * (`before_send_traces`, acceptance 3 F4-08).
   */
  jobId?: string;
  /** número (channel_sessions.id do CRM) — chave da serialização e do estado anti-ban. */
  channelSessionId: string;
  body: string;
  /** `contacts.is_blocked` lido no get_lead_context deste turno; OR com a leitura direta da fonte no gate stop. */
  optedOutThisTurn: boolean;
  /** Agente do turno (`ai_agents.id`), quando o chamador o conhece. */
  agentId?: string | null;
  /** channel_sessions.daily_message_limit do CRM (fonte única do cap absoluto). */
  crmDailyLimit: number | null;
  /**
   * Este envio é RESPOSTA a uma mensagem recebida (janela `resposta*`, 0495) ou
   * disparo/retomada (janela `window*`)? OMITIDO = disparo — o default que deixa …
   */
  resposta?: boolean;
  /**
   * Arma o `tetoDeRespostasGate` (#4590): N respostas automáticas por CONVERSA
   * dentro de W minutos, com a conversa junto — o par inteiro num objeto só para …
   */
  tetoDeRespostas?: TetoDeRespostasArmado;
  now: Date;
  /** injeções de teste (jitter determinístico + espera sem relógio real). */
  rng?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** override da cadeia (testes); default `BEFORE_SEND_GATES`. */
  gates?: readonly Gate[];
  /**
   * Classificador semântico de promessa (F4-02) — closure ASYNC injetada por quem monta o
   * run (com tenantId/llm cfg/registry fechados dentro;
   */
  classifyPromiseSemantic?: (body: string) => Promise<PromiseClassification>;
  /**
   * Conferência de fato (#2231): a terceira camada, chamada FORA do lock (antes
   * de tomar conexão, junto da F4-02) com o corpo do modelo.
   */
  conferirAfirmacoes?: (body: string) => Promise<ConferenciaDeFato | null>;
  /** Modo do gate de disclosure (F4-05) quando a 1ª mensagem sai sem disclosure: */
  disclosureMode?: DisclosureMode;
  /**
   * Conformidade LGPD (F4-09) montada de fonte confiável (CRM lido no turno via
   * get_lead_context — regra dura nº 1).
   */
  lgpd?: LgpdInput;
  /** Guardrail anti-alucinação de casos humanos (spec 15 §10.2, Wave 4) — ver `GateContext`. */
  casesEnabled?: boolean;
  hasOpenCase?: boolean;
  openedCaseThisTurn?: boolean;
  /** Ver `GateContext.humanPromiseExtraTargets`. Ausente = só cargos genéricos. */
  humanPromiseExtraTargets?: readonly string[];
  /**
   * Arma o `internalVocabularyGate`. Ausente (default) = gate no-op — ver a justificativa
   * do default em `GateContext.internalVocabularyEnforced`:
   */
  enforceInternalVocabulary?: boolean;
  /**
   * Arma o `clinicalClaimGate` — ver `GateContext.clinicalClaimEnforced`. Ausente
   * (default) = no-op.
   */
  enforceClinicalClaim?: boolean;
  /** Arma o `commercialRestrictionGate` (#2877). AUSENTE não é "desligado": */
  enforceCommercialRestriction?: boolean;
  /**
   * Desarma o `spinningGate` para ESTA tentativa. Ausente = armado (ver
   * `GateContext.spinningEnforced` para a razão da assimetria e para a conta que …
   */
  enforceSpinning?: boolean;
  /**
   * Arma o `agendaStallGate` para ESTA tentativa — ver `GateContext.agenda`. Ausente = gate
   * no-op (retrocompatível com todo caller que não conhece agenda, ex.: `followup-turn.ts`).
   */
  agenda?: GateContext['agenda'];
  /** Ver `GateContext.horariosDaAgenda`. Ausente = gate no-op. */
  horariosDaAgenda?: GateContext['horariosDaAgenda'];
  /** Ver `GateContext.followup`. Ausente = o `casePromiseGate` não alivia nada. */
  followup?: GateContext['followup'];
  /** Coletor do mesmo turno: sem efeito confirmado, não afirmar registro. */
  registro?: GateContext['registro'];
  /** Ver `GateContext.lastroComercial`. Ausente = gate no-op. */
  lastroComercial?: GateContext['lastroComercial'];
  /**
   * Pausa humana do turno, paga ANTES de o guardrail tomar conexão/transação
   * (issue #654) — o porquê está no corpo de `runBeforeSend`.
   */
  esperaForaDoLock?: () => Promise<void>;
  /**
   * Enviado SÓ se TODOS os gates passarem — ChannelAdapter (própria tx/idempotência). Recebe o
   * corpo FINAL (o disclosureGate F4-05 pode emendá-lo via `amendBody`):
   */
  send: (body: string) => Promise<ChannelSendResult>;
}

/** Pure chain shared by real delivery and preview; no locks, writes or transport. */
export function evaluateBeforeSend(
  initial: GateContext,
  gates: readonly Gate[] = BEFORE_SEND_GATES,
) {
  const ctx = { ...initial };
  const trace: GateTraceEntry[] = [];
  let veto: { gate: string; code: string; message: string; nextAllowedAt?: Date } | null = null;
  let throttleWaitMs = 0;
  for (const gate of gates) {
    if (veto !== null) {
      trace.push({ gate: gate.name, verdict: 'skipped' });
      continue;
    }
    const verdict = gate.evaluate(ctx);
    if (verdict.pass) {
      // Gate que não se aplicava ao canal entra no trace como 'skipped' COM código
      // (invariante 4):
      trace.push(
        verdict.skipped !== undefined
          ? { gate: gate.name, verdict: 'skipped', code: verdict.skipped }
          : { gate: gate.name, verdict: 'pass' },
      );
      if (verdict.waitMs !== undefined && verdict.waitMs > throttleWaitMs)
        throttleWaitMs = verdict.waitMs;
      // Emenda de corpo (F4-05 inject): o corpo a enviar passa a ser o emendado; gates
      // seguintes na cadeia o veem (ex.: spinning avalia o texto que de fato vai ao lead).
      if (verdict.amendBody !== undefined) ctx.body = verdict.amendBody;
    } else {
      trace.push({
        gate: gate.name,
        verdict: 'veto',
        code: verdict.code,
        ...(verdict.detail !== undefined ? { detail: verdict.detail } : {}),
      });
      veto = {
        gate: gate.name,
        code: verdict.code,
        message: verdict.reason,
        ...(verdict.nextAllowedAt !== undefined ? { nextAllowedAt: verdict.nextAllowedAt } : {}),
      };
    }
  }
  return { body: ctx.body, trace, veto, throttleWaitMs };
}

/** A linha de trace da reescrita de estilo (#378 / PR #1139). */
function rastroDoEstilo(
  estilo: LeituraDosAjustes | null,
  antes: string,
  depois: string,
): GateTraceEntry[] {
  if (estilo === null) return [];
  if (estilo.leituraFalhou)
    return [{ gate: 'ajustes_de_estilo', verdict: 'skipped', code: 'leitura_falhou' }];
  const ligados = (Object.keys(estilo.ajustes) as AjusteDeEstilo[]).filter(
    (ajuste) => estilo.ajustes[ajuste],
  );
  if (ligados.length === 0)
    return [{ gate: 'ajustes_de_estilo', verdict: 'skipped', code: 'desligado' }];
  if (antes === depois)
    return [
      {
        gate: 'ajustes_de_estilo',
        verdict: 'skipped',
        code: 'sem_mudanca',
        detail: { ligados: ligados.join(',') },
      },
    ];
  return [
    {
      gate: 'ajustes_de_estilo',
      verdict: 'pass',
      code: 'aplicado',
      detail: { ligados: ligados.join(','), delta: depois.length - antes.length },
    },
  ];
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Roda a cadeia before_send para UMA tentativa de envio. Curto-circuita no 1º veto
 * (o resto da cadeia é registrado como 'skipped');
 */
/** Falha FECHADA — a regra mora em `restricaoComercialBarra`, a mesma do atalho inline do follow-up. */
async function resolverRestricaoComercial(args: RunBeforeSendArgs, body: string): Promise<boolean> {
  if (args.enforceCommercialRestriction !== undefined) return args.enforceCommercialRestriction;
  if (args.approvedReply !== undefined || args.meetingDelivery !== undefined) return false;
  return restricaoComercialBarra(body, () => comercialExigeHumano(args.pool, args.tenantId), (m, c) => args.log.warn(m, c));
}

export async function runBeforeSend(args: RunBeforeSendArgs): Promise<BeforeSendResult> {
  const gates = args.gates ?? BEFORE_SEND_GATES;
  // ANTES de tomar conexão, de propósito: preferência de estilo não precisa do
  // lock, e uma consulta que falha DENTRO da transação a deixa abortada — a …
  const estilo =
    args.enforceInternalVocabulary !== undefined
      ? await lerAjustesDeEstiloDaOrg(args.pool, args.tenantId)
      : null;

  // O campo `enforceInternalVocabulary` tem três estados no seam:
  const bodyDoModelo =
    estilo !== null ? aplicarAjustesDeEstilo(args.body, estilo.ajustes) : args.body;

  // Restrição comercial (#2877) — fora do lock pela mesma razão do estilo acima.
  // Só consulta quando o corpo tem cara de preço:
  const restricaoComercial = await resolverRestricaoComercial(args, bodyDoModelo);

  // ═══ A CONFERÊNCIA SEMÂNTICA DE PROMESSA RODA FORA DO LOCK ═══
  const [, semanticPromise, factualClaim] = await Promise.all([
    // Fora do lock (nem conexão tomada): aqui não existe transação aberta para segurar.
    args.esperaForaDoLock ? args.esperaForaDoLock() : undefined,
    args.classifyPromiseSemantic ? args.classifyPromiseSemantic(bodyDoModelo) : null,
    // Conferência de fato (#2231): mesma razão da F4-02 — grava llm_calls por outra conexão.
    args.conferirAfirmacoes ? args.conferirAfirmacoes(bodyDoModelo) : null,
  ]);

  const client = await args.pool.connect();
  // #2506: consulta que estoura o query_timeout rejeita sem destruir o socket
  // (pg 8.23).
  let erroNaTransacao: Error | undefined;
  // #2426: marca que a transação já foi commitada/rollbackada à mão. Nada pode ser
  // rollbackado de novo depois disso (um `rollback` tardio só geraria WARNING no pg e …
  let transacaoFechada = false;
  // #2426: trace capturado assim que a cadeia evalua, para a auditoria DURÁVEL ser gravada
  // FORA da janela da transação (commit no caminho enviado, rollback no veto/erro) — nunca …
  let traceDaAuditoria: GateTraceEntry[] | undefined;
  try {
    await client.query('begin');
    // Serialização por número: dois workers no MESMO channel_session esperam a vez.
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [args.channelSessionId]);

    // Estado confiável carregado SOB o lock (os contadores de cap/janela de copies
    // são racy — precisam ver o que o worker anterior já efetivou).
    const provider = await loadChannelProvider(client, args.tenantId, args.channelSessionId);
    if (
      args.meetingDelivery &&
      (args.meetingDelivery.organizationId !== args.tenantId ||
        args.meetingDelivery.jobId !== args.jobId)
    )
      throw new Error('meet_scope_mismatch');
    const meetingPolicy = args.meetingDelivery
      ? await assertMeetingDeliveryPg(client, args.meetingDelivery)
      : null;
    if (
      meetingPolicy &&
      (meetingPolicy.contactId !== args.leadId ||
        meetingPolicy.channelSessionId !== args.channelSessionId)
    )
      throw new Error('meet_scope_mismatch');
    if (args.agentOperation) await assertAgentOperationPg(client, args.agentOperation);
    const replyPolicy = args.approvedReply
      ? await assertApprovedReplyPg(client, args.approvedReply)
      : null;
    if (
      args.approvedReply &&
      (args.approvedReply.organizationId !== args.tenantId ||
        args.approvedReply.jobId !== args.jobId ||
        replyPolicy?.contact_id !== args.leadId ||
        replyPolicy?.channel_session_id !== args.channelSessionId ||
        replyPolicy?.body !== args.body)
    )
      throw new Error('reply_scope_mismatch');

    // O motivo sai da MESMA leitura (uma coluna a mais no mesmo select): quem
    // veta por etiqueta interna não pode ser anunciado ao modelo como opt-out.
    const stopDaFonte = await readStopFlags(
      client,
      args.tenantId,
      args.leadId,
      meetingPolicy?.humanCommand === true || replyPolicy !== null,
    );
    const optedOut = args.optedOutThisTurn || stopDaFonte.stopped;
    const pacingCfg = await loadChannelKnobs(
      client,
      args.tenantId,
      args.channelSessionId,
      args.log,
    );
    const pacingState = await loadPacingState(client, args.tenantId, args.channelSessionId, {
      now: args.now,
      timezone: pacingCfg.knobs.timezone,
      numberActivatedAt: pacingCfg.numberActivatedAt,
    });
    const spinningKnobs = await loadSpinningKnobs(
      client,
      args.tenantId,
      args.channelSessionId,
      args.log,
    );
    const window = await loadRecentCopies(
      client,
      args.tenantId,
      args.channelSessionId,
      spinningKnobs.windowSize,
    );
    // #4590 — a contagem de respostas desta CONVERSA, lida sob o MESMO lock do
    // número:
    const respostasDaConversa =
      args.tetoDeRespostas !== undefined
        ? await carregarRespostasDaConversa(client, {
            organizationId: args.tenantId,
            armado: args.tetoDeRespostas,
            now: args.now,
            log: args.log,
          })
        : undefined;
    // org de fonte confiável (RunBeforeSendArgs.tenantId = organization_id do row do job) — regra dura nº 1.
    const promise = await loadPromiseTable(client, args.tenantId);
    // Disclosure (F4-05): template por ponteiro da org + detecção de 1º outbound via
    // send_ledger (só conta se há template — sem template o gate é no-op de qualquer forma).
    const disclosure = await loadDisclosureTemplate(client, args.tenantId);
    // "1º outbound" (send_ledger accepted == 0): sinal compartilhado pelo disclosure (F4-05) e
    // pelo gate LGPD (F4-09). Só consulta o ledger se ALGUM dos dois precisa (senão no-op).
    const isFirstOutbound =
      disclosure !== null || args.lgpd !== undefined
        ? (await countPriorAcceptedSends(client, args.tenantId, args.leadId)) === 0
        : false;

    const lastInboundAt = await readLastInboundAt(
      client,
      args.tenantId,
      args.leadId,
      args.channelSessionId,
    );

    const ctx: GateContext = {
      now: args.now,
      body: bodyDoModelo,
      optedOut,
      ...(args.optedOutThisTurn !== true && stopDaFonte.motivo !== null
        ? { motivoDoStop: stopDaFonte.motivo }
        : {}),
      provider,
      messagingWindow: { lastInboundAt, ...(args.isTemplate === true ? { isTemplate: true } : {}) },
      pacing: {
        knobs: pacingCfg.knobs,
        state: pacingState,
        crmDailyLimit: args.crmDailyLimit,
        rng: args.rng,
        ...(args.resposta !== undefined ? { resposta: args.resposta } : {}),
      },
      spinning: { knobs: spinningKnobs, window },
      ...(respostasDaConversa !== undefined ? { tetoDeRespostas: respostasDaConversa } : {}),
      ...(args.enforceSpinning === false ? { spinningEnforced: false as const } : {}),
      promise: {
        table: promise?.table ?? null,
        ...(promise?.versionId !== undefined ? { versionId: promise.versionId } : {}),
      },
      semanticPromise,
      factualClaim,
      disclosure: {
        template: disclosure?.body ?? null,
        ...(disclosure?.versionId !== undefined ? { versionId: disclosure.versionId } : {}),
        isFirstOutbound,
        mode: args.disclosureMode ?? 'inject',
      },
      lgpd: args.lgpd !== undefined ? { ...args.lgpd, isFirstOutbound } : null,
      casesEnabled: args.casesEnabled ?? false,
      hasOpenCase: args.hasOpenCase ?? false,
      openedCaseThisTurn: args.openedCaseThisTurn ?? false,
      ...(args.humanPromiseExtraTargets !== undefined
        ? { humanPromiseExtraTargets: args.humanPromiseExtraTargets }
        : {}),
      internalVocabularyEnforced: args.enforceInternalVocabulary ?? false,
      clinicalClaimEnforced: args.enforceClinicalClaim ?? false,
      commercialRestrictionEnforced: restricaoComercial,
      ...(args.agenda !== undefined ? { agenda: args.agenda } : {}),
      ...(args.horariosDaAgenda !== undefined ? { horariosDaAgenda: args.horariosDaAgenda } : {}),
      ...(args.followup !== undefined ? { followup: args.followup } : {}),
      ...(args.registro !== undefined ? { registro: args.registro } : {}),
      ...(args.lastroComercial !== undefined ? { lastroComercial: args.lastroComercial } : {}),
    };

    const { body: evaluatedBody, trace: traceDaCadeia, veto, throttleWaitMs } = evaluateBeforeSend(ctx, gates);
    // Reescrever o texto do modelo sem deixar rastro é mudar o que o cliente lê
    // sem ninguém poder auditar depois.
    const trace: GateTraceEntry[] = [...rastroDoEstilo(estilo, args.body, bodyDoModelo), ...traceDaCadeia];
    traceDaAuditoria = trace;
    ctx.body = evaluatedBody;
    emitTrace(args.log, args.channelSessionId, trace);

    // #2426 — as escritas DURÁVEIS (trace de auditoria, timeline do veto, escalação LGPD)
    // saem da JANELA da transação.

    if (veto !== null) {
      // Nada foi escrito na tx: rollback fecha a transação e solta o lock. O envio NÃO acontece.
      await client.query('rollback');
      transacaoFechada = true;
      // Auditoria DURÁVEL por run (F4-08 acc 3): escrita autônoma no pool — o trace do VETO
      // tem de sobreviver ao rollback ACIMA. Nunca bloqueia o message-plane:
      const traceId = await persistTrace(args, trace, veto);
      // Wave 3 (CORE 2), cenário 11: o agente decidir NÃO falar é evento. Silêncio com motivo
      // é informação; silêncio sem registro é abandono. Só o VETO entra na timeline.
      if (traceId) {
        try {
          const r = await emitVetoActivity({
            pool: args.pool,
            organizationId: args.tenantId,
            contactId: args.leadId,
            traceId,
            gate: veto.gate,
            code: veto.code,
            agentId: args.agentId ?? null,
            // O texto e o trecho vão SÓ na linha da timeline: o rastro da cadeia
            // (`persistTrace`) segue sem corpo e sem trecho (Spec 34, C7).
            textoBarrado: bodyDoModelo,
            trecho: veto.gate === 'commercial_restriction' ? trechoComercialNaSaida(bodyDoModelo) : null,
          });
          if (!r.routed) {
            args.log.info('veto sem negócio para pendurar: registrado no event_log', {
              channel_session_id: args.channelSessionId,
              reason: r.reason,
            });
          }
        } catch (err) {
          // A timeline do veto não pode derrubar o veto.
          args.log.error('failed to record veto activity (continuing)', {
            channel_session_id: args.channelSessionId,
            error: err instanceof Error ? err.name : 'unknown',
          });
        }
      }
      // Veto de LGPD (F4-09): escala à inbox do runtime (regra dura nº 13) para o DPO/comercial
      // regularizar.
      if (veto.code.startsWith('lgpd_')) {
        await escalateLgpdVeto(
          args.pool,
          { tenantId: args.tenantId, leadId: args.leadId, code: veto.code },
          args.log,
        );
      }
      return { status: 'vetoed', trace, ...veto };
    }

    // Throttle: espera o gap restante (bounded pelos knobs) antes do envio.
    if (throttleWaitMs > 0) await (args.sleep ?? realSleep)(throttleWaitMs);

    // ctx.body é o corpo FINAL (emendado pelo disclosureGate F4-05 quando aplicável).
    if (args.approvedReply && ctx.body !== args.body)
      throw new Error('reply_body_changed_reapproval_required');
    const outcome = await args.send(ctx.body);

    // Registra pacing + copy SÓ no envio físico fresco ('sent'). 'already_sent'/'queued'
    // já foram (ou serão) contabilizados na tentativa original — o ledger F2-06 faz as …
    if (outcome.kind === 'sent') {
      await recordSend(client, args.tenantId, args.channelSessionId, args.now, {
        resposta: tipoDeEnvio(args.resposta) === 'resposta',
      });
      // Simetria com o gate desarmado: quem não é julgado pela janela não entra
      // nela. Ver `GateContext.spinningEnforced`.
      if (args.enforceSpinning !== false) {
        await recordCopy(client, args.tenantId, args.channelSessionId, ctx.body, args.now);
      }
    }
    await client.query('commit');
    transacaoFechada = true;
    // Auditoria DURÁVEL por run (F4-08 acc 3): gravada DEPOIS do commit — antes, o insert em
    // `before_send_traces` (FK `contacts`) saía pelo pool enquanto a tx aberta segurava o …
    await persistTrace(args, trace, null);
    return { status: 'sent', outcome, trace };
  } catch (err) {
    erroNaTransacao = err instanceof Error ? err : new Error(String(err));
    // Uma tx já fechada (commit/rollback explícito acima) não pode ser rollback de novo.
    if (!transacaoFechada) {
      await rollback(client, err);
      // Auditoria da tentativa que ERROU (ex.: envio com o transporte fora): o rollback desfaz
      // a tx, mas a linha de auditoria é autônoma no pool e sobrevive — gravada AQUI, fora da …
      if (traceDaAuditoria !== undefined) await persistTrace(args, traceDaAuditoria, null);
    }
    throw err;
  } finally {
    client.release(erroNaTransacao);
  }
}

/** O canal desta sessão, do banco (migration 0087) — nunca suposto. */
/**
 * Provider da sessão. Exportado porque o TURNO também precisa: é o que decide se a
 * ferramenta de template entra no run (canal sem janela não tem o que fazer com ela …
 */
export async function loadChannelProvider(
  db: Queryable,
  organizationId: string,
  channelSessionId: string,
): Promise<ChannelProvider> {
  const { rows } = await db.query<{ provider: string }>(
    'select provider from channel_sessions where organization_id = $1 and id = $2',
    [organizationId, channelSessionId],
  );
  const provider = rows[0]?.provider;
  return provider === undefined ? DEFAULT_CHANNEL_PROVIDER : (provider as ChannelProvider);
}

/**
 * STOP direto da fonte (pós-fusão, mesmo banco): `contacts.is_blocked` OR
 * `contacts.force_human` OR `contacts.is_personal` OR `contacts.ai_opt_out` OR a …
 */
export async function readStopFlags(
  db: Queryable,
  organizationId: string,
  contactId: string,
  humanMeetingCommand = false,
): Promise<{ stopped: boolean; motivo: MotivoDoStop | null }> {
  // Pessoal não recebe nem via encontro (spec 21, etapa 11): o `or is_personal`
  // vale nos DOIS ramos — o veto segue o bloqueio até aqui.
  const { rows } = await db.query<{
    stopped: boolean;
    contato_interno: boolean;
    stop_por_handoff: boolean;
  }>(
    humanMeetingCommand
      ? 'select (is_blocked or is_personal) as stopped, false as contato_interno, false as stop_por_handoff from contacts where organization_id = $1 and id = $2'
      // `ai_opt_out` (issue 2379): a marca permanente "sempre atendimento
      // humano" entra no MESMO stop, e não numa nova consulta — o custo é …
      : `select (is_blocked or force_human or is_personal or ai_opt_out or i.contato_interno) as stopped,
                i.contato_interno,
                (force_human and not (is_blocked or is_personal or ai_opt_out)) as stop_por_handoff
           from contacts
           cross join lateral (select (${sqlContatoInterno('contacts')}) as contato_interno) i
          where organization_id = $1 and id = $2`,
    [organizationId, contactId],
  );
  const linha = rows[0];
  if (linha?.stopped !== true) return { stopped: false, motivo: null };
  return {
    stopped: true,
    // Etiqueta interna vence o handoff: "Devolver ao automático" não a desfaz,
    // e a tela não pode prometer uma devolução que o gate recusaria.
    motivo:
      linha.contato_interno === true
        ? 'contato_interno'
        : linha.stop_por_handoff === true
          ? 'atendimento_com_humano'
          : 'contato_bloqueado',
  };
}

/** `conversations.last_inbound_at` da conversa deste turno — o INSUMO da janela de 24h. */
async function readLastInboundAt(
  db: Queryable,
  organizationId: string,
  contactId: string,
  channelSessionId: string,
): Promise<Date | null> {
  const { rows } = await db.query<{ last_inbound_at: Date | null }>(
    `select last_inbound_at from conversations
      where organization_id = $1 and contact_id = $2 and channel_session_id = $3
      order by last_inbound_at desc nulls last
      limit 1`,
    [organizationId, contactId, channelSessionId],
  );
  return rows[0]?.last_inbound_at ?? null;
}

/** Trace estruturado: uma linha por gate avaliado (ids não são PII; corpo nunca é logado). */
function emitTrace(log: Logger, channelSessionId: string, trace: GateTraceEntry[]): void {
  for (const entry of trace) {
    log.info('before_send gate avaliado', {
      channel_session_id: channelSessionId,
      gate: entry.gate,
      verdict: entry.verdict,
      ...(entry.code !== undefined ? { code: entry.code } : {}),
      // detected vs allowed (só promise): números/rótulos, nunca o corpo (sem PII).
      ...(entry.detail ?? {}),
    });
  }
}

/**
 * O TIPO do envio que a tentativa representava — vocabulário fechado da coluna
 * `before_send_traces.tipo_envio` (migration 0535, #2112).
 */
export type TipoDeEnvio = 'resposta' | 'disparo';

/**
 * `resposta` verdadeiro vira `resposta`; TODO o resto (omitido = disparo, que é
 * o default da cadeia) vira `disparo`.
 */
export function tipoDeEnvio(resposta: boolean | undefined): TipoDeEnvio {
  return resposta === true ? 'resposta' : 'disparo';
}

/** Persiste o trace da tentativa em `before_send_traces` para export por run (F4-08 acc 3). */
async function persistTrace(
  args: RunBeforeSendArgs,
  trace: GateTraceEntry[],
  veto: { gate: string; code: string } | null,
): Promise<string | null> {
  if (args.jobId === undefined) return null;
  try {
    const { rows } = await args.pool.query<{ id: string }>(
      `insert into before_send_traces
         (organization_id, job_id, contact_id, channel_session_id, trace, vetoed_gate, vetoed_code, tipo_envio)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning id`,
      [
        args.tenantId,
        args.jobId,
        args.leadId,
        args.channelSessionId,
        JSON.stringify(trace),
        veto?.gate ?? null,
        veto?.code ?? null,
        // #2112: o TIPO da tentativa vai junto com o veto — é o que permite ao
        // aviso de retenção avaliar a janela certa (resposta × disparo).
        tipoDeEnvio(args.resposta),
      ],
    );
    return rows[0]?.id ?? null;
  } catch (err) {
    args.log.error('failed to persist before_send audit trace (continuing: the logger is the backup)', {
      channel_session_id: args.channelSessionId,
      error: err instanceof Error ? err.name : 'unknown',
    });
    return null;
  }
}

async function rollback(client: pg.PoolClient, cause: unknown): Promise<void> {
  try {
    await client.query('rollback');
  } catch (rollbackErr) {
    throw new AggregateError(
      [cause, rollbackErr],
      'rollback failed after an error in the before_send chain',
    );
  }
}
