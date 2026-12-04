import { guardServiceEffect } from "@/lib/atendimento/fronteira-server";

import { z } from 'zod';
import type pg from 'pg';

import { expectativaDeAtendimento } from '@/lib/escalacao/disponibilidade';
import { camposDoCardDoContatoNoBanco } from '@/lib/leads/campos-do-resumo-da-passagem';
import { EVENTO_AVISO_HANDOFF, MARCA_EPISODIO_HANDOFF, MARCA_SOLICITACAO_HANDOFF } from '@/lib/escalacao/aviso-de-handoff';
import {
  CHAVE_DO_HANDOFF_TECNICO,
  derivacaoPendenteDoGatilho,
  turnoSemPalavraDoCliente,
} from '@/lib/escalacao/handoff-tecnico';
import {
  montarBriefingDaPassagem,
  type BriefingDaPassagem,
  type CheckpointParaBriefing,
} from '@/lib/escalacao/briefing-da-passagem';
import {
  corpoCurtoDoAviso,
  linhaDoAvisoAoCliente,
  registrarPassagem,
  type DesfechoDoAvisoDaPassagem,
  type MotivoDaPassagem,
  type OrigemDaPassagem,
} from '@/lib/escalacao/passagem';
import { traduzir } from '@/lib/i18n/dicionario';
import { normalizarIdioma, type Idioma } from '@/lib/i18n/idiomas';
import { internalContactSql } from '@/lib/contacts/tags-internas';
import { CONVERSATION_TERMINAL_STATUSES } from '@/lib/schemas';
import { ehOptOutProvavel } from '@/lib/opt-out/deteccao';
import { emitAgentActivityForContact } from '@/lib/leads/agent-activity';

import type { DesfechoDoAviso } from './aviso-de-escalacao';

import type { Logger } from '../obs/logger';
import { cancelPendingCronsForLead } from '../cron/scheduler';
import { findForbiddenKey, zodIssuesSummary } from './lead-state';
import type { DeclaracaoDoTurno } from './declaracao';


const SILENCE_INFINITY = 'infinity';


function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '');
}


const HUMAN_HANDOFF_PATTERNS: readonly RegExp[] = [
  /\b(?:falar|conversar)\s+com\s+(?:um[a]?\s+)?(?:atendente|humano|pessoa|gente|consultor|vendedor|representante|responsavel)\b/,
  /\bme\s+(?:passa|passe|transfere|transfira|encaminha|encaminhe|manda|mande)\s+(?:pra|para|pro)\s+(?:um[a]?\s+)?(?:atendente|humano|pessoa|gente|setor|comercial)\b/,
  /\batendimento\s+humano\b/,
  /\b(?:atendente|humano|pessoa)\s+de\s+verdade\b/,
];


export function detectHumanHandoffRequest(message: string): boolean {
  if (message.trim() === '') return false;
  const normalized = normalize(message);
  return HUMAN_HANDOFF_PATTERNS.some((re) => re.test(normalized));
}




export interface MensagemDoHistorico {
  direction: 'inbound' | 'outbound';
  body: string;
  sent_at?: string;
}


const SECONDS_FROM_GREETING_AUTOMATIC = 60;


const SEPARATOR_OF_ITEM = /\n|\s[/|•]\s/;


const OPTION_NUMBERED = /(?:^|\n|\s[/|•]\s)\s*\*{0,2}\d{1,2}\s*[-–—.)\]]|\*\d{1,2}\*|\d\ufe0f?\u20e3/g;


const ITEM_NUMBERED = /^\s*\*{0,2}\d{1,2}\s*[-–—.)\]]|\*\d{1,2}\*|\d\ufe0f?\u20e3/;


const INSTRUCTIONS_OF_MENU: readonly RegExp[] = [
  /\bdigite\s+(?:o\s+|a\s+)?(?:numero|opcao|palavra)\b/,
  /\b(?:responda|responde|escolha|escolhe|selecione|seleciona|aperte|toque)\s+(?:com\s+)?(?:o\s+|a\s+|um\s+|uma\s+)?(?:numero|opcao|palavra)\b/,
  /\bopcao\s+desejada\b/,
  /\bmenu\s+(?:de\s+opcoes|abaixo|acima|principal)\b/,
  /\b(?:as|nas)\s+opcoes\s+(?:abaixo|acima|ao\s+lado)\b/,
];


const MARKERS_OF_ROBOT: readonly RegExp[] = [
  /(?<!\bnao\s+)\bsou\s+(?:o|a|um|uma)\s+(?:assistente\s+(?:virtual|digital)|robo|bot)\b/,
  /\best[ae]\s+(?:e\s+uma\s+(?:mensagem|resposta)\s+automatica|(?:mensagem|resposta)\s+e\s+automatica)\b/,
];


export function ehMenuDeOpcoesNumeradas(mensagem: string): boolean {
  if (mensagem.trim() === '') return false;
  const normalizedLocal = normalize(mensagem);
  if (INSTRUCTIONS_OF_MENU.some((re) => re.test(normalizedLocal))) return true;
  const options = normalizedLocal.match(OPTION_NUMBERED);
  return options !== null && new Set(options.map((o) => o.replace(/\D/gu, ''))).size >= 2;
}


export function pedidoEhOpcaoDoMenu(mensagem: string): boolean {
  if (!ehMenuDeOpcoesNumeradas(mensagem)) return false;
  const normalizedLocal2 = normalize(mensagem);
  const numbered = normalizedLocal2.split(SEPARATOR_OF_ITEM).filter((item) => ITEM_NUMBERED.test(item));
  if (numbered.some((item) => HUMAN_HANDOFF_PATTERNS.some((re) => re.test(item)))) return true;
  return numbered.length > 0 && INSTRUCTIONS_OF_MENU.some((re) => re.test(normalizedLocal2));
}


export function ehMensagemDeRobo(mensagem: string): boolean {
  if (mensagem.trim() === '') return false;
  const normalizedLocal3 = normalize(mensagem);
  return MARKERS_OF_ROBOT.some((re) => re.test(normalizedLocal3));
}


export function chegouNaJanelaDaSaudacaoAutomatica(
  mensagem: string,
  history: readonly MensagemDoHistorico[],
): boolean {
  const opening = history[0];
  if (opening === undefined || opening.direction !== 'outbound') return false;

  const bodyLocal = mensagem.trim();
  let evaluated: MensagemDoHistorico | null = null;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const m = history[i];
    if (m !== undefined && m.direction === 'inbound' && m.body.trim() === bodyLocal) {
      evaluated = m;
      break;
    }
  }
  if (evaluated === null) return false;

  const t0 = typeof opening.sent_at === 'string' ? Date.parse(opening.sent_at) : NaN;
  const t1 = typeof evaluated.sent_at === 'string' ? Date.parse(evaluated.sent_at) : NaN;
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return false;

  const seconds = (t1 - t0) / 1000;
  return seconds >= 0 && seconds <= SECONDS_FROM_GREETING_AUTOMATIC;
}


export function ehRespostaDeRobo(
  mensagem: string,
  historyLocal: readonly MensagemDoHistorico[] = [],
): boolean {
  if (mensagem.trim() === '') return false;
  if (pedidoEhOpcaoDoMenu(mensagem)) return true;
  if (ehMensagemDeRobo(mensagem)) return true;
  return chegouNaJanelaDaSaudacaoAutomatica(mensagem, historyLocal);
}


/**
 * True se a última mensagem do lead SUGERE opt-out. A regra mora em
 * `lib/opt-out/deteccao.ts` — a MESMA que a ingestão usa para gravar o bloqueio …
 */
export function detectAmbiguousOptOut(message: string): boolean {
  return ehOptOutProvavel(message);
}

/**
 * NO-OP de runs futuros (acceptance 2): o lead está em handoff quando force_human está
 * setado no contato OU alguma conversa dele ainda está silenciada (bot_silenced_until no …
 */

/**
 * Lista de status terminais em SQL (`'closed', 'archived'`), derivada da fonte
 * única em `lib/schemas/messaging.ts`.
 */
const STATUS_TERMINAL_IN_SQL = CONVERSATION_TERMINAL_STATUSES.map((s) => `'${s}'`).join(', ');


export interface OpcoesDaGuardaDeHandoff {

  conversationId?: string | null;
}

export async function isLeadInHandoff(
  db: pg.Pool,
  tenantId: string,
  leadId: string,
  optionsLocal: OpcoesDaGuardaDeHandoff = {},
): Promise<boolean> {
  const conversationId = optionsLocal.conversationId ?? null;


  const scope = conversationId === null ? '' : 'and v.id = $3';
  const { rows } = await db.query<{ handoff: boolean }>(
    `select (
       c.force_human
       -- A marca PERMANENTE "sempre atendimento humano" (issue 2379): mesma
       -- leitura, mesmo efeito — o turno nem começa. force_human é a trava de
       -- handoff, que a devolução limpa; esta é a que ela não alcança.
       or c.ai_opt_out
       or ${internalContactSql('c')}
       or exists (
         select 1 from conversations v
         where v.organization_id = $1 and v.contact_id = c.id
           -- #4146: conversa ENCERRADA não cala mais ninguém. Sem esta linha, o
           -- silêncio de uma conversa arquivada seguia vetando as outras do
           -- mesmo contato, para sempre ('infinity' não vence nunca).
           and v.status not in (${STATUS_TERMINAL_IN_SQL})
           and v.bot_silenced_until is not null and v.bot_silenced_until > now()
           ${scope}
       )
     ) as handoff
     from contacts c
     where c.organization_id = $1 and c.id = $2`,
    scope === '' ? [tenantId, leadId] : [tenantId, leadId, conversationId],
  );
  return rows[0]?.handoff === true;
}

export interface HandoffIds {
  tenantId: string;
  leadId: string;

  conversationId: string;
}


export async function performHumanHandoff(
  db: pg.Pool,
  ids: HandoffIds,
  opts: {
    reason: string;
    conversationSummary: string;
    inboxTitle?: string;

    passagem?: {
      origem: OrigemDaPassagem;
      motivoCodigo: MotivoDaPassagem;

      briefing: BriefingDaPassagem;
      casoId?: string | null;

      idioma?: Idioma;
    };

    avisoAoLead?: DesfechoDoAviso;

    derivacaoPendente?: { messageId: string };

    camposColetados?: Readonly<Record<string, string>>;
    log: Logger;
  },
): Promise<void> {

  await guardServiceEffect();
  await db.query(`update contacts set force_human = true where organization_id = $1 and id = $2`, [
    ids.tenantId,
    ids.leadId,
  ]);



  const markFromDerivation = opts.derivacaoPendente
    ? JSON.stringify({
        [CHAVE_DO_HANDOFF_TECNICO]: {
          causa: "derivacao_ausente",
          message_id: opts.derivacaoPendente.messageId,
          motivo_gravado: opts.reason,
        },
      })
    : "{}";

  await guardServiceEffect();
  const conversationMuted = await db.query<{ aviso_episodio: string }>(
    `update conversations
        set status = case when status = 'ai_handling' then 'pending' else status end,
            bot_silenced_until = $3,
            last_handoff_at = now(),
            last_handoff_reason = $4,
            -- marcado_em sai do now() do BANCO, o mesmo relógio do created_at
            -- das mensagens com que a reação compara (handoff-tecnico.ts).
            metadata = (coalesce(metadata, '{}'::jsonb) - $5::text)
                       || case when $6::jsonb = '{}'::jsonb then '{}'::jsonb
                               else jsonb_set($6::jsonb, array[$5::text, 'marcado_em'], to_jsonb(now())) end
                       || jsonb_build_object($7::text,
                            case when bot_silenced_until > now()
                                      and metadata->>$7::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
                                 then metadata->>$7::text else gen_random_uuid()::text end),
            active_ai_agent_id = null,
            active_intent = null,
            active_agent_set_at = null,
            -- #4318: a passagem explícita pendente também cai — se o bot voltar,
            -- o roteador decide de novo em vez de reassumir por inércia.
            active_agent_transfer_at = null
      where organization_id = $1 and id = $2
      returning metadata->>$7::text as aviso_episodio`,
    [ids.tenantId, ids.conversationId, SILENCE_INFINITY, opts.reason, CHAVE_DO_HANDOFF_TECNICO, markFromDerivation, MARCA_EPISODIO_HANDOFF],
  );


  const episodeOfNotice = conversationMuted.rows[0]?.aviso_episodio ?? null;

  // (c) Cancela os crons PENDENTES do lead (follow-ups agendados — F3-01/02). Idempotente,
  // via o cancel compartilhado (mesma garantia que o opt-out irrevogável usa — F4-07).
  await guardServiceEffect();
  await cancelPendingCronsForLead(db, ids.tenantId, ids.leadId);


  if (opts.passagem !== undefined) {
    await guardServiceEffect();
    const recorded = await registrarPassagem(db, {
      organizationId: ids.tenantId,
      contactId: ids.leadId,
      conversationId: ids.conversationId,
      casoId: opts.passagem.casoId ?? null,
      motor: 'engine',
      origem: opts.passagem.origem,
      motivoCodigo: opts.passagem.motivoCodigo,
      briefing: opts.passagem.briefing,
      ...(opts.avisoAoLead !== undefined ? { aviso: outcomeFromHandoff(opts.avisoAoLead) } : {}),
    });


    if (!recorded.gravada) {
      opts.log.warn('passagem não registrada — o aviso sai, o contexto não', { erro: recorded.erro });
    }
  }



  if (opts.passagem === undefined && hasFieldsCollected(opts.camposColetados)) {
    await guardServiceEffect();
    const briefing = montarBriefingDaPassagem({
      checkpoint: null,
      camposColetados: opts.camposColetados,
      motivo: { codigo: 'verificacao_manual' },
    });
    const recordedLocal = await registrarPassagem(db, {
      organizationId: ids.tenantId,
      contactId: ids.leadId,
      conversationId: ids.conversationId,
      motor: 'engine',
      origem: 'runtime_nativo',
      motivoCodigo: 'verificacao_manual',
      briefing,
    });

    if (!recordedLocal.gravada) {
      opts.log.warn('passagem com dados coletados não registrada — o aviso sai, os campos não', {
        erro: recordedLocal.erro,
      });
    }
  }


  await guardServiceEffect();
  await db.query(
    `with alvo as (
       select id, body from agent_inbox_items
        where organization_id = $1 and kind = 'handoff' and ref_kind = 'conversation'
          and ref_id = $4 and status = 'open'
        order by created_at desc limit 1
     ), adendo as (
       update agent_inbox_items i
          set body = coalesce(i.body, '') || chr(10) || chr(10) || $3, severity = 'critical'
         from alvo where i.id = alvo.id
       returning i.id
     ), criado as (
       insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
       select $1, 'handoff', 'critical', $2, $3, 'conversation', $4
        where not exists (select 1 from alvo)
       returning id
     ), evento as (
       -- Central e solicitação saem no MESMO commit. Sem opt-in, só a Central.
       insert into event_log (id, organization_id, event_type, entity_kind, entity_id, payload, metadata)
       select $5::uuid, $1, $6, 'conversation', $4,
              jsonb_build_object('central_id', central.id), '{"source":"human_handoff"}'::jsonb
         from (select id from adendo union all select id from criado) central
        where $5::uuid is not null
          and exists (select 1 from config_aviso_de_caso where organization_id = $1 and ligado)
          -- Opção própria das transferências (ligada por padrão): a mesma régua de
          -- avisoDeTransferenciaLigado — só o booleano false desliga.
          and exists (select 1 from organizations where id = $1
                        and (settings->'crm'->'avisar_transferencia_no_whatsapp') is distinct from 'false'::jsonb)
          and exists (select 1 from conversations where organization_id = $1 and id = $4
                        and metadata->>$8::text = $5::text
                        and metadata->>$7::text is distinct from $5::text)
       on conflict (id) do nothing returning id
     )
     -- A poda normal de event_log não pode permitir outro aviso no mesmo episódio.
     update conversations set metadata = coalesce(metadata, '{}'::jsonb)
       || jsonb_build_object($7::text, $5::text)
      where organization_id = $1 and id = $4
        and metadata->>$8::text = $5::text
        and exists (select 1 from evento)`,
    [
      ids.tenantId,


      opts.inboxTitle ??
        traduzir(
          'Human handoff requested — take over the conversation',
          opts.passagem?.idioma ?? (await languageFromOrganization(db, ids.tenantId, opts.log)),
        ),
      await bodyFromCentral(db, ids.tenantId, opts),
      ids.conversationId,
      episodeOfNotice,
      EVENTO_AVISO_HANDOFF,
      MARCA_SOLICITACAO_HANDOFF,
      MARCA_EPISODIO_HANDOFF,
    ],
  );

  // (e) A IDA na linha do tempo do NEGÓCIO. `triggerHandoff` (o caminho do CRM)
  // já gravava `handoff_triggered`;
  try {
    const routedLocal = await emitAgentActivityForContact({
      pool: db,
      organizationId: ids.tenantId,
      contactId: ids.leadId,
      type: 'handoff_triggered',
      sourceModule: 'human-handoff',
      sourceId: ids.conversationId,
      reason: 'Conversation handed to a person',
      payload: { conversation_id: ids.conversationId },
    });
    if (!routedLocal.routed) {
      opts.log.warn('handoff: atividade não roteada para um negócio', { reason: routedLocal.reason });
    }
  } catch (err) {
    opts.log.warn('handoff: atividade da passagem não foi gravada', {
      error: err instanceof Error ? err.message.slice(0, 200) : 'erro desconhecido',
    });
  }

  // PII fora do log — e agora de verdade. A linha anterior logava `opts.reason`,
  // que no caminho do caso escalado É O TEXTO QUE O ATENDENTE ESCREVEU sobre o …
  opts.log.info('handoff humano aplicado (force_human + silêncio + crons cancelados + inbox)', {
    motivo_codigo: opts.passagem?.motivoCodigo ?? 'nao_declarado',
    origem: opts.passagem?.origem ?? 'nao_declarada',
  });
}


function hasFieldsCollected(fields: Readonly<Record<string, string>> | undefined): boolean {
  if (fields === undefined) return false;
  return Object.values(fields).some((v) => typeof v === 'string' && v.trim() !== '');
}


function outcomeFromHandoff(aviso: DesfechoDoAviso): DesfechoDoAvisoDaPassagem {
  if (aviso.avisado) return { avisado: true };
  return {
    avisado: false,
    ...(aviso.motivoCodigo !== undefined ? { motivoCodigo: aviso.motivoCodigo } : {}),
  };
}


async function languageFromOrganization(db: pg.Pool, tenantId: string, log: Logger): Promise<Idioma> {
  try {
    const { rows } = await db.query<{ locale: string | null }>(
      'select locale from organizations where id = $1',
      [tenantId],
    );
    return normalizarIdioma(rows[0]?.locale ?? null);
  } catch (err) {
    log.warn('idioma da organização não lido — aviso da Central em português', {
      error: err instanceof Error ? err.message.slice(0, 120) : 'erro desconhecido',
    });
    return 'en';
  }
}


async function bodyFromCentral(
  db: pg.Pool,
  tenantId: string,
  opts: {
    reason: string;
    avisoAoLead?: DesfechoDoAviso;
    passagem?: { motivoCodigo: MotivoDaPassagem; idioma?: Idioma };
    log: Logger;
  },
): Promise<string> {
  const language = opts.passagem?.idioma ?? (await languageFromOrganization(db, tenantId, opts.log));
  const t = (texto: string): string => traduzir(texto, language);
  const aviso = opts.avisoAoLead === undefined ? null : outcomeFromHandoff(opts.avisoAoLead);
  if (opts.passagem === undefined) {
    const row = linhaDoAvisoAoCliente(aviso, t);
    return [`${t('Reason')}: ${opts.reason}.`, ...(row === null ? [] : [row])].join(' · ');
  }
  return corpoCurtoDoAviso({ motivoCodigo: opts.passagem.motivoCodigo, aviso }, t);
}

/** Whitelist EXATA do payload da tool (mesmo padrão .strict() da F2-10/F3-02). */
export const requestHumanHandoffInputSchema = z.strictObject({
  motivo_codigo: z.enum(['requested_human', 'critical_stage']).optional(),
  reason: z.string().min(1).max(500).optional(),
  por_que: z.string().min(1).max(500).optional(),
  o_que_tentei: z
    .array(
      z.strictObject({
        o_que: z.string().min(1).max(200),
        desfecho: z.string().min(1).max(200).optional(),
      }),
    )
    .max(6)
    .optional(),
  cliente_quer: z.string().min(1).max(300).optional(),
});

const PAYLOAD_TEACHING =
  "Accepted fields: motivo_codigo (requested_human for a request for a person; critical_stage for a step of the conversation that requires a human to finish), por_que (why you're handing it over, in one sentence), o_que_tentei (short list of what you already tried, with the outcome of each), cliente_quer (what the person is asking for, in their own words). `reason` is still accepted as a synonym for por_que. Nothing else. Lead, organization and conversation come from the runtime, never from the tool payload.";

export type RequestHumanHandoffResult =
  | { ok: true; status: 'handoff_solicitado'; message: string }
  | { ok: false; error: { code: 'invalid_payload'; message: string } };

/**
 * Wrapper da tool request_human_handoff exposta ao modelo. Valida o payload e delega a
 * performHumanHandoff. Erros de DB (ex.:
 */
export async function applyRequestHumanHandoff(
  db: pg.Pool,
  ids: HandoffIds,
  opts: {
    conversationSummary: string;

    avisoAoLead?: DesfechoDoAviso;

    contextoDoTurno?: {
      checkpoint?: CheckpointParaBriefing | null;
      pendentesDoCliente?: readonly string[];
      declaracaoDoTurno?: DeclaracaoDoTurno | null;
    };

    gatilho?: { inboundMessageId?: string };
    log: Logger;
  },
  rawInput: unknown,
): Promise<RequestHumanHandoffResult> {
  const forbidden = findForbiddenKey(rawInput);
  if (forbidden !== null) {
    return { ok: false, error: { code: 'invalid_payload', message: `unrecognized fields: ${forbidden}. ${PAYLOAD_TEACHING}` } };
  }
  const parsed = requestHumanHandoffInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, error: { code: 'invalid_payload', message: `invalid payload in request_human_handoff (${zodIssuesSummary(parsed.error)}). ${PAYLOAD_TEACHING}` } };
  }


  // O que o MODELO declarou é dado NÃO CONFIÁVEL, e a montagem sabe disso:
  const declared = parsed.data;
  const byThat = declared.por_que ?? declared.reason ?? null;


  const reasonCode = declared.motivo_codigo ?? 'low_confidence';


  const fieldsOfCard = await camposDoCardDoContatoNoBanco(db, ids.tenantId, ids.leadId);
  const briefing = montarBriefingDaPassagem({
    checkpoint: opts.contextoDoTurno?.checkpoint ?? null,
    declaradoPeloModelo: {
      ...(declared.o_que_tentei !== undefined ? { tentativas: declared.o_que_tentei } : {}),
      cliente_quer: declared.cliente_quer ?? null,
    },
    ...(opts.contextoDoTurno?.pendentesDoCliente !== undefined
      ? { pendentesDoCliente: opts.contextoDoTurno.pendentesDoCliente }
      : {}),
    ...(opts.contextoDoTurno?.declaracaoDoTurno !== undefined
      ? { declaracaoDoTurno: opts.contextoDoTurno.declaracaoDoTurno }
      : {}),
    ...(Object.keys(fieldsOfCard).length > 0 ? { camposColetados: fieldsOfCard } : {}),
    motivo: { codigo: reasonCode, texto: byThat },
  });



  const derivationPending = turnoSemPalavraDoCliente(opts.contextoDoTurno?.pendentesDoCliente)
    ? await derivacaoPendenteDoGatilho(db, ids.tenantId, opts.gatilho?.inboundMessageId)
    : null;

  await performHumanHandoff(db, ids, {
    reason: byThat ?? reasonCode,
    conversationSummary: briefing.body,
    passagem: { origem: 'ferramenta_do_modelo', motivoCodigo: reasonCode, briefing },
    ...(opts.avisoAoLead !== undefined ? { avisoAoLead: opts.avisoAoLead } : {}),
    ...(derivationPending !== null ? { derivacaoPendente: derivationPending } : {}),
    log: opts.log,
  });



  const { frase: phrase } = await expectativaDeAtendimento(db, ids.tenantId, new Date());



  const alreadyNotified =
    opts.avisoAoLead === undefined || opts.avisoAoLead.avisado
      ? 'The lead was ALREADY told that a person will take over.'
      : 'WARNING: couldn\'t notify the lead (the channel refused the message); the team was alerted to this.';

  return {
    ok: true,
    status: 'handoff_solicitado',
    message:
      `Human handoff triggered; the conversation left automated support. ${alreadyNotified} ${phrase} End the turn NOW — you can no longer send messages to this lead.`,
  };
}


export function buildHandoffSummary(
  previous: {
    commitments: string[];
    objections: string[];
    next_action: string | null;
    rolling_summary: string;

    declaracao?: DeclaracaoDoTurno | null;
  } | null,
): string {
  return montarBriefingDaPassagem({ checkpoint: previous }).body;
}
