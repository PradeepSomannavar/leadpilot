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


import {
  CODIGO_DO_TETO_DE_RESPOSTAS,
  carregarRespostasDaConversa,
  tetoDeRespostasGate,
} from '../agent/teto-de-respostas';
import type { RespostasDaConversa, TetoDeRespostasArmado } from '../agent/teto-de-respostas';


import { capabilitiesOf, DEFAULT_CHANNEL_PROVIDER } from '@/lib/channels/capabilities';
import { isWindowOpen } from './messaging-window';
import type { ChannelProvider } from '@/lib/channels/capabilities';
import { aplicarAjustesDeEstilo, lerAjustesDeEstiloDaOrg } from './ajustes-de-estilo-da-org';
import type { AjusteDeEstilo, LeituraDosAjustes } from './ajustes-de-estilo-da-org';
import { renderVetoDeAfirmacao, type ConferenciaDeFato } from './factual-claim';


import { internalContactSql } from '@/lib/contacts/tags-internas';
import { avaliarHorarios, type HorariosDaAgenda } from './horario-da-agenda';
import { concessoesSemLastro, renderVetoDeConcessaoSemLastro, type LastroComercial } from './lastro-comercial';


export interface GateContext {
  now: Date;

  body: string;
  /**
   * STOP irrevogável: `contacts.is_blocked` OR `contacts.force_human`, lidos DIRETO da
   * fonte (mesmo banco pós-fusão — não existe mais cache) SOB o lock desta tentativa …
   */
  optedOut: boolean;

  motivoDoStop?: MotivoDoStop;

  provider: ChannelProvider;

  messagingWindow?: {

    lastInboundAt: Date | null;

    isTemplate?: boolean;
  };
  pacing: {
    knobs: PacingKnobs;
    state: PacingState;
    crmDailyLimit: number | null;
    rng?: () => number;

    resposta?: boolean;
  };
  spinning: {
    knobs: SpinningKnobs;
    window: RecentCopy[];
  };

  tetoDeRespostas?: RespostasDaConversa;

  promise: {
    table: PromiseTable | null;
    versionId?: string;
  };

  semanticPromise: PromiseClassification | null;

  disclosure: {
    template: string | null;
    versionId?: string;
    isFirstOutbound: boolean;
    mode: DisclosureMode;
  };

  lgpd: (LgpdInput & { isFirstOutbound: boolean }) | null;
  /**
   * Guardrail anti-alucinação de casos humanos (spec 15 §10.2, Wave 4) — a invariante
   * sagrada é: o lead NUNCA recebe promessa-de-humano sem um caso aberto.
   */
  casesEnabled: boolean;
  hasOpenCase: boolean;
  openedCaseThisTurn: boolean;

  humanPromiseExtraTargets?: readonly string[];

  factualClaim?: ConferenciaDeFato | null;
  internalVocabularyEnforced?: boolean;

  clinicalClaimEnforced?: boolean;

  commercialRestrictionEnforced?: boolean;

  spinningEnforced?: boolean;

  agenda?: { active: boolean; ferramentas: readonly string[]; toolCalledThisTurn: boolean };

  horariosDaAgenda?: HorariosDaAgenda;

  followup?: { disponivel: boolean; agendadoNesteTurno: boolean };

  registro?: { active: boolean; ferramentas: readonly string[]; efeitos: EfeitoDasEscrituras };

  lastroComercial?: LastroComercial;
}


export type GateVerdict =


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


export const concessaoSemLastroGate: Gate = {
  name: 'concessao_sem_lastro',
  evaluate: (ctx) => {
    if (ctx.lastroComercial === undefined) return { pass: true };
    const foundItems = concessoesSemLastro(ctx.body, ctx.lastroComercial);
    return foundItems.length === 0
      ? { pass: true }
      : {
          pass: false,
          code: 'concessao_sem_lastro',
          reason: renderVetoDeConcessaoSemLastro(foundItems),
          // Só os átomos (tipo, moeda, número, nome do termo), nunca o corpo — sem PII.
          detail: { sem_lastro: foundItems.join(',') },
        };
  },
};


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


export const casePromiseGate: Gate = {
  name: 'case_promise',
  evaluate: (ctx) => {
    const humanLexicon = detectHumanPromise(ctx.body, ctx.humanPromiseExtraTargets);


    const explicitHandoff = humanLexicon
      ? detectHumanHandoffPromise(ctx.body, ctx.humanPromiseExtraTargets)
      : false;
    const humanOnlyReturn = humanLexicon && !explicitHandoff;


    if (ctx.followup !== undefined) {
      const assistantReturn =
        !explicitHandoff &&
        (detectarPromessaDeRetornoDoAssistente(ctx.body) ||
          ctx.semanticPromise?.retornoSoDoAssistente === true ||


          humanOnlyReturn);
      if (assistantReturn) {
        if (ctx.followup.agendadoNesteTurno === true) return { pass: true };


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


    const lexicon = humanLexicon;
    const semantic = ctx.semanticPromise?.prometeuRetornoHumano === true;
    const lexicalReturn = detectarPromessaDeRetornoDoAssistente(ctx.body);
    if (!lexicon && !semantic && !lexicalReturn) return { pass: true };


    const assistantPromise =
      !lexicon && (ctx.semanticPromise?.retornoSoDoAssistente === true || lexicalReturn);


    if (
      (assistantPromise || humanOnlyReturn) &&
      ctx.followup?.agendadoNesteTurno === true
    ) {


      return { pass: true };
    }
    return {
      pass: false,
      code: 'case_promise_without_case',
      reason:
        (assistantPromise || humanOnlyReturn) && ctx.followup?.disponivel === true
          ? "You promised to talk to the customer again, but didn't leave the follow-up booked. Call the schedule_followup tool (scheduling the follow-up) OR open_human_case (describing what's needed) OR rephrase the message without promising a follow-up."
          : humanOnlyReturn
            ? "You promised the team would reply later, but didn't leave the follow-up booked. Rephrase the message without promising a follow-up (there's no schedulable follow-up this turn) OR call the open_human_case tool if the conversation really needs a person now."
            : "You promised to involve a human but didn't open a case. Call the open_human_case tool (describing what's needed) OR rephrase the message without promising a human.",
    };
  },
};


export const internalVocabularyGate: Gate = {
  name: 'internal_vocabulary',
  evaluate: (ctx) => {
    if (ctx.internalVocabularyEnforced !== true) return { pass: true };
    const finding = detectarVazamentoInterno(ctx.body);
    if (!finding.achou) return { pass: true };
    return {
      pass: false,
      code: 'internal_vocabulary_leak',
      reason: renderVetoDeVazamento(finding.termos),


      detail: { leaked_count: finding.termos.length, leaked_kinds: finding.categorias.join(',') },
    };
  },
};


export const clinicalClaimGate: Gate = {
  name: 'clinical_claim',
  evaluate: (ctx) => {
    if (ctx.clinicalClaimEnforced !== true) return { pass: true };
    const finding = detectarAfirmacaoClinica(ctx.body);
    if (!finding.achou) return { pass: true };
    return {
      pass: false,
      code: 'clinical_claim',
      reason: renderVetoDeAfirmacaoClinica(finding.categorias),


      detail: { clinical_kinds: finding.categorias.join(',') },
    };
  },
};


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


const CALENDAR_STALL_PATTERN =
  /\b(vou|estou|iremos|vamos)\b[^.!?\n]{0,10}\b(verificando|verificar|confirmando|confirmar|consultando|consultar|organizando|organizar)\b(?:[^.!?\n]{0,80}\b(?:hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b|\s+(?:[oa]s?\s+)?(?:meu\s+|minha\s+|seu\s+|sua\s+|nosso\s+|nossa\s+|teu\s+|tua\s+)?(?:atendimento|consulta|sess[aã]?o)\b)/i;


const CUSTOMER_PRONOUN = String.raw`\b(?:voce|vc|ce|tu)\b`;
const CALENDAR_STALL_CHECK_PATTERN = new RegExp(
  String.raw`\b(vou|estou|iremos|vamos)\b(?:(?!${CUSTOMER_PRONOUN})[^.!?\n]){0,50}` +
    String.raw`(?<!\ba )\bver\b(?!\s*[:;,])(?:(?!${CUSTOMER_PRONOUN})[^.!?\n]){0,25}` +
    String.raw`\b(hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b`,
  'i',
);


const CALENDAR_CONFIRMED_PATTERN =
  /\b(agendamento|hor[aá]rio|encaixe|vaga|visita)\b[^.!?\n]{0,30}\b(esta|está|ficou|fica|segue)\b[^.!?\n]{0,20}\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b/i;


const CALENDAR_REVERSED_CONFIRMATION_PATTERN = new RegExp(
  String.raw`\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b` +


    String.raw`(?=[^.!?\n]{0,80}\b(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|amanh[ãa]|hoje|dia\s+\d{1,2}\s*[/\-]\s*\d{1,2})\b)` +

    String.raw`[^.!?\n]{0,80}?\b\d{1,2}(?::\d{2}|h\b)`,
  'i',
);


function unaccented(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '');
}


export function anunciaVerificacaoDeAgenda(body: string): boolean {
  const b = unaccented(body);
  return CALENDAR_STALL_PATTERN.test(b) || CALENDAR_STALL_CHECK_PATTERN.test(b);
}


export function nomesDasFerramentas(names: readonly string[]): string {
  const marked = names.map((n) => `\`${n}\``);
  if (marked.length <= 1) return marked.join('');
  return `${marked.slice(0, -1).join(', ')} ou ${marked[marked.length - 1]}`;
}


export const agendaStallGate: Gate = {
  name: 'agenda_stall',
  evaluate: (ctx) => {
    if (ctx.agenda === undefined || !ctx.agenda.active) return { pass: true };
    if (ctx.agenda.toolCalledThisTurn) return { pass: true };
    const unaccentedBody = unaccented(ctx.body);
    const stall = anunciaVerificacaoDeAgenda(ctx.body);
    const confirmedWithoutChecking =
      CALENDAR_CONFIRMED_PATTERN.test(unaccentedBody) ||
      CALENDAR_REVERSED_CONFIRMATION_PATTERN.test(unaccentedBody);
    if (!stall && !confirmedWithoutChecking) return { pass: true };
    return {
      pass: false,
      code: 'agenda_stall_sem_ferramenta',

      reason: (() => {
        const tools =
          ctx.agenda.ferramentas.length > 0
            ? nomesDasFerramentas(ctx.agenda.ferramentas)
            : 'a ferramenta de agenda';
        return confirmedWithoutChecking
          ? `You claimed a time is confirmed/booked without having called ${tools} THIS turn. Never say it's confirmed without the tool having actually recorded it — call the tool and reply based on its result.`
          : `You promised to check/confirm a time without having called ${tools} THIS turn. Call the tool now and reply based on its result — don't repeat the promise without checking.`;
      })(),
    };
  },
};


export const horarioDaAgendaGate: Gate = {
  name: 'horario_da_agenda',
  evaluate: (ctx) => {
    const v = avaliarHorarios(ctx.body, ctx.now, ctx.horariosDaAgenda);
    return v.pass ? { pass: true } : { pass: false, code: v.code, reason: v.reason };
  },
};


export const registroSemEfeitoGate: Gate = {
  name: 'registro_sem_efeito',
  evaluate: (ctx) => {
    const registro = ctx.registro;
    if (registro === undefined || !registro.active || registro.ferramentas.length === 0) {
      return { pass: true };
    }
    if (!detectarAfirmacaoDeRegistro(ctx.body)) return { pass: true };


    if (registro.ferramentas.some((f) => registro.efeitos.produziuEfeito(f))) return { pass: true };
    const outcomes = registro.ferramentas.map((f) => registro.efeitos.desfechoDe(f));


    const outcome: LeituraDoEfeito = outcomes.includes('incerto')
      ? 'incerto'
      : outcomes.includes('falhou')
        ? 'falhou'
        : 'nao_tentada';
    return {
      pass: false,
      code: 'registro_afirmado_sem_efeito',
      reason: renderNoEffectRecordVeto(outcome, nomesDasFerramentas(registro.ferramentas)),
      // Rótulo, nunca o corpo (sem PII) — o trace e o log leem daqui.
      detail: { desfecho: outcome },
    };
  },
};


function renderNoEffectRecordVeto(outcome: LeituraDoEfeito, tools: string): string {
  const honestPath =
    "Tell the customer what's true — the interest is NOT recorded yet — and call the tool now, replying based on its result. If you can't record it, say you'll pass it to the team instead of claiming it's done.";
  if (outcome === 'incerto') {
    return (
      `You said the interest was recorded, but ${tools} had NO confirmed outcome this turn: it's not known whether it saved. Don't claim success or repeat the write — ask the team to check and tell the customer you'll confirm.`
    );
  }
  if (outcome === 'falhou') {
    return (
      `You claimed the interest was recorded, but ${tools} FAILED this turn (refusal or error), so the record doesn't exist. ${honestPath}`
    );
  }
  return (
    `You claimed you recorded the interest without having called ${tools} THIS turn. ${honestPath}`
  );
}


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



export const messagingWindowGate: Gate = {
  name: 'messaging_window',
  evaluate: (ctx) => {
    const caps = capabilitiesOf(ctx.provider);


    if (caps.freeformOutsideWindow) return { pass: true, skipped: 'not_applicable' };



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


          detail: { matchCount: decision.matchCount },
        };
  },
};




export const BEFORE_SEND_CHAIN_VERSION = 14;


export const factualClaimGate: Gate = {
  name: 'factual_claim',
  evaluate: (ctx) => {
    const review = ctx.factualClaim;
    if (review === null || review === undefined) return { pass: true };
    if (review.veredito === 'nao_conferido') return { pass: true, skipped: 'nao_conferido' };
    if (review.estado !== 'decidindo') return { pass: true };
    if (review.veredito === 'passa') return { pass: true };
    return {
      pass: false,
      code: review.veredito === 'contradiz' ? 'factual_claim_contradicted' : 'factual_claim_unsupported',

      reason: renderVetoDeAfirmacao(review.veredito, review.frase),
      detail: { veredito: review.veredito, frases: review.quantidadeDeFrases },
    };
  },
};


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

      message: string;
      nextAllowedAt?: Date;
      trace: GateTraceEntry[];
    };

export interface RunBeforeSendArgs {
  agentOperation?: AgentOperationContext;
  approvedReply?: ApprovedReplyContext;

  meetingDelivery?: MeetingDeliveryContext;
  pool: pg.Pool;
  log: Logger;
  tenantId: string;
  leadId: string;

  isTemplate?: boolean;

  jobId?: string;

  channelSessionId: string;
  body: string;
  /** `contacts.is_blocked` lido no get_lead_context deste turno; OR com a leitura direta da fonte no gate stop. */
  optedOutThisTurn: boolean;

  agentId?: string | null;

  crmDailyLimit: number | null;

  resposta?: boolean;

  tetoDeRespostas?: TetoDeRespostasArmado;
  now: Date;

  rng?: () => number;
  sleep?: (ms: number) => Promise<void>;

  gates?: readonly Gate[];

  classifyPromiseSemantic?: (body: string) => Promise<PromiseClassification>;

  conferirAfirmacoes?: (body: string) => Promise<ConferenciaDeFato | null>;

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

  humanPromiseExtraTargets?: readonly string[];

  enforceInternalVocabulary?: boolean;

  enforceClinicalClaim?: boolean;

  enforceCommercialRestriction?: boolean;

  enforceSpinning?: boolean;

  agenda?: GateContext['agenda'];

  horariosDaAgenda?: GateContext['horariosDaAgenda'];

  followup?: GateContext['followup'];

  registro?: GateContext['registro'];

  lastroComercial?: GateContext['lastroComercial'];

  esperaForaDoLock?: () => Promise<void>;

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


      trace.push(
        verdict.skipped !== undefined
          ? { gate: gate.name, verdict: 'skipped', code: verdict.skipped }
          : { gate: gate.name, verdict: 'pass' },
      );
      if (verdict.waitMs !== undefined && verdict.waitMs > throttleWaitMs)
        throttleWaitMs = verdict.waitMs;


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


function styleTrace(
  style: LeituraDosAjustes | null,
  before: string,
  after: string,
): GateTraceEntry[] {
  if (style === null) return [];
  if (style.leituraFalhou)
    return [{ gate: 'ajustes_de_estilo', verdict: 'skipped', code: 'leitura_falhou' }];
  const enabledItems = (Object.keys(style.ajustes) as AjusteDeEstilo[]).filter(
    (adjustment) => style.ajustes[adjustment],
  );
  if (enabledItems.length === 0)
    return [{ gate: 'ajustes_de_estilo', verdict: 'skipped', code: 'desligado' }];
  if (before === after)
    return [
      {
        gate: 'ajustes_de_estilo',
        verdict: 'skipped',
        code: 'sem_mudanca',
        detail: { ligados: enabledItems.join(',') },
      },
    ];
  return [
    {
      gate: 'ajustes_de_estilo',
      verdict: 'pass',
      code: 'aplicado',
      detail: { ligados: enabledItems.join(','), delta: after.length - before.length },
    },
  ];
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));



async function resolveCommercialRestriction(args: RunBeforeSendArgs, body: string): Promise<boolean> {
  if (args.enforceCommercialRestriction !== undefined) return args.enforceCommercialRestriction;
  if (args.approvedReply !== undefined || args.meetingDelivery !== undefined) return false;
  return restricaoComercialBarra(body, () => comercialExigeHumano(args.pool, args.tenantId), (m, c) => args.log.warn(m, c));
}

export async function runBeforeSend(args: RunBeforeSendArgs): Promise<BeforeSendResult> {
  const gates = args.gates ?? BEFORE_SEND_GATES;


  const style =
    args.enforceInternalVocabulary !== undefined
      ? await lerAjustesDeEstiloDaOrg(args.pool, args.tenantId)
      : null;


  const bodyDoModelo =
    style !== null ? aplicarAjustesDeEstilo(args.body, style.ajustes) : args.body;



  const commercialRestriction = await resolveCommercialRestriction(args, bodyDoModelo);


  const [, semanticPromise, factualClaim] = await Promise.all([

    args.esperaForaDoLock ? args.esperaForaDoLock() : undefined,
    args.classifyPromiseSemantic ? args.classifyPromiseSemantic(bodyDoModelo) : null,

    args.conferirAfirmacoes ? args.conferirAfirmacoes(bodyDoModelo) : null,
  ]);

  const client = await args.pool.connect();


  let transactionError: Error | undefined;


  let transactionClosed = false;


  let auditTrace: GateTraceEntry[] | undefined;
  try {
    await client.query('begin');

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



    const sourceStop = await readStopFlags(
      client,
      args.tenantId,
      args.leadId,
      meetingPolicy?.humanCommand === true || replyPolicy !== null,
    );
    const optedOut = args.optedOutThisTurn || sourceStop.stopped;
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


    const conversationResponses =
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


    const disclosure = await loadDisclosureTemplate(client, args.tenantId);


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
      ...(args.optedOutThisTurn !== true && sourceStop.motivo !== null
        ? { motivoDoStop: sourceStop.motivo }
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
      ...(conversationResponses !== undefined ? { tetoDeRespostas: conversationResponses } : {}),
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
      commercialRestrictionEnforced: commercialRestriction,
      ...(args.agenda !== undefined ? { agenda: args.agenda } : {}),
      ...(args.horariosDaAgenda !== undefined ? { horariosDaAgenda: args.horariosDaAgenda } : {}),
      ...(args.followup !== undefined ? { followup: args.followup } : {}),
      ...(args.registro !== undefined ? { registro: args.registro } : {}),
      ...(args.lastroComercial !== undefined ? { lastroComercial: args.lastroComercial } : {}),
    };

    const { body: evaluatedBody, trace: chainTrace, veto, throttleWaitMs } = evaluateBeforeSend(ctx, gates);


    const trace: GateTraceEntry[] = [...styleTrace(style, args.body, bodyDoModelo), ...chainTrace];
    auditTrace = trace;
    ctx.body = evaluatedBody;
    emitTrace(args.log, args.channelSessionId, trace);




    if (veto !== null) {

      await client.query('rollback');
      transactionClosed = true;


      const traceId = await persistTrace(args, trace, veto);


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


    if (throttleWaitMs > 0) await (args.sleep ?? realSleep)(throttleWaitMs);


    if (args.approvedReply && ctx.body !== args.body)
      throw new Error('reply_body_changed_reapproval_required');
    const outcome = await args.send(ctx.body);



    if (outcome.kind === 'sent') {
      await recordSend(client, args.tenantId, args.channelSessionId, args.now, {
        resposta: tipoDeEnvio(args.resposta) === 'resposta',
      });


      if (args.enforceSpinning !== false) {
        await recordCopy(client, args.tenantId, args.channelSessionId, ctx.body, args.now);
      }
    }
    await client.query('commit');
    transactionClosed = true;


    await persistTrace(args, trace, null);
    return { status: 'sent', outcome, trace };
  } catch (err) {
    transactionError = err instanceof Error ? err : new Error(String(err));

    if (!transactionClosed) {
      await rollback(client, err);


      if (auditTrace !== undefined) await persistTrace(args, auditTrace, null);
    }
    throw err;
  } finally {
    client.release(transactionError);
  }
}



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


  const { rows } = await db.query<{
    stopped: boolean;
    contato_interno: boolean;
    stop_por_handoff: boolean;
  }>(
    humanMeetingCommand
      ? 'select (is_blocked or is_personal) as stopped, false as contato_interno, false as stop_por_handoff from contacts where organization_id = $1 and id = $2'


      : `select (is_blocked or force_human or is_personal or ai_opt_out or i.contato_interno) as stopped,
                i.contato_interno,
                (force_human and not (is_blocked or is_personal or ai_opt_out)) as stop_por_handoff
           from contacts
           cross join lateral (select (${internalContactSql('contacts')}) as contato_interno) i
          where organization_id = $1 and id = $2`,
    [organizationId, contactId],
  );
  const row = rows[0];
  if (row?.stopped !== true) return { stopped: false, motivo: null };
  return {
    stopped: true,


    motivo:
      row.contato_interno === true
        ? 'contato_interno'
        : row.stop_por_handoff === true
          ? 'atendimento_com_humano'
          : 'contato_bloqueado',
  };
}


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


export type TipoDeEnvio = 'resposta' | 'disparo';


export function tipoDeEnvio(response: boolean | undefined): TipoDeEnvio {
  return response === true ? 'resposta' : 'disparo';
}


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
