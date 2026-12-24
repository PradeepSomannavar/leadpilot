
import type pg from 'pg';

import { readConfiguredNoticePhrase } from '@/lib/escalation/notice-configured-phrase';

import {
  readClosedOnNationalHoliday,
  readCustomerServiceWindow,
  type CustomerServiceWindow,
} from './customer-service-window';
import {
  readHolidayAfterHoursNoticeText,
  readAfterHoursNoticeText,
} from './notice-time-outside';
import { normalizeFollowupFromDb } from './followup-window';
import { readKeywordFilter } from './word-trigger-key';
import { readKnowledgeMode } from './knowledge-modo';
import {
  evaluateAudience,
  loadContactFacts,
  readTriggerAudience,
  type AudienceDecision,
  type AgentAudience,
} from './trigger-publico';

export interface PublishedAgentConfig {
  operationMode?: 'automatic' | 'assisted';
  pausedAt?: string | null;
  operationRevision?: string;
  agentId: string;
  versionId: string;
  agentName: string;
  systemPrompt: string;
  provider: string;
  model: string;
  credentialId: string | null;

  reserveProvider?: string | null;
  reserveModel?: string | null;
  maxSteps: number;
  historyMessageWindow: number;
  historyTokenWindow: number;
  handoffKeywords: string[];
  handoffToolEnabled: boolean;

  handoffLegalEnabled?: boolean;
  proposalAiDraftEnabled: boolean;
  splitMessages: boolean;
  splitMaxChars: number;

  inboundDebounceMs: number | null;

  replyMinIntervalMs: number | null;

  multimodalInput: boolean;

  imageVisionEnabled?: boolean;

  casesEnabled: boolean;

  followup?: unknown;

  toolIds: string[];

  knowledgeSourceIds: string[];

  skillNames: string[] | null;

  knowledgeMode?: 'busca' | 'leitura_direta';

  activeKbVersionId: string | null;

  ragTopK: number;
  ragSimilarityThreshold: number;

  operatorEnabled: boolean;

  operatorModel: string | null;

  operatorToolIds: string[];

  pipelineIds: string[];

  janelaDeAtendimento: CustomerServiceWindow | null;

  filtroDePalavraChave?: RegExp | null;

  avisoForaDoHorario?: string | null;

  fraseDoAviso?: string | null;

  avisoDeFeriadoForaDoHorario?: string | null;

  naoAtenderEmFeriadoNacional?: boolean;

  mcpExternoNoAtendimento?: boolean;

  versionCreatedBy: string | null;
  agentCreatedBy: string | null;

  vozEnabled: boolean;

  vozQuando: 'nunca' | 'espelhar' | 'sempre' | 'quando_pede';

  publico?: AgentAudience | null;

  vozVoiceId?: string | null;
}

interface Row {
  operation_mode: 'automatic' | 'assisted';
  paused_at: string | null;
  operation_revision: string;
  agent_id: string;
  version_id: string;
  agent_name: string;
  system_prompt: string;
  provider: string;
  model: string;
  credential_id: string | null;
  reserve_provider: string | null;
  reserve_model: string | null;
  max_steps: number;
  history_message_window: number;
  history_token_window: number;
  handoff_keywords: string[] | null;
  handoff_tool_enabled: boolean;
  handoff_legal_enabled: boolean;
  proposal_ai_draft_enabled: boolean;
  split_messages: boolean;
  split_max_chars: number;
  inbound_debounce_ms: number | null;
  reply_min_interval_ms: number | null;
  multimodal_input: boolean;
  image_vision_enabled: boolean | null;
  cases_enabled: boolean;
  followup: unknown;
  tool_ids: string[] | null;
  active_kb_version_id: string | null;
  config: Record<string, unknown> | null;
  operator_enabled: boolean | null;
  operator_model: string | null;
  operator_tool_ids: string[] | null;
  pipeline_ids: string[] | null;
  knowledge_source_ids: string[] | null;
  skill_names: string[] | null;
  trigger_config: unknown;
  version_created_by: string | null;
  agent_created_by: string | null;
  voice_enabled: boolean | null;
  voice_reply_mode: string | null;
}

const SELECT_AGENT_CONFIG_COLUMNS = `a.operation_mode,a.paused_at,a.operation_revision::text,a.id as agent_id,
            v.id as version_id,
            a.name as agent_name,
            v.system_prompt,
            v.provider,
            v.model,
            v.credential_id,
            v.reserve_provider,
            v.reserve_model,
            v.max_steps,
            v.history_message_window,
            v.history_token_window,
            v.handoff_keywords,
            v.handoff_tool_enabled,
            v.handoff_legal_enabled,
            v.proposal_ai_draft_enabled,
            v.split_messages,
            v.split_max_chars,
            v.inbound_debounce_ms,
            v.reply_min_interval_ms,
            v.multimodal_input,
            v.image_vision_enabled,
            v.cases_enabled,
            v.followup,
            v.tool_ids,
            a.active_kb_version_id,
            a.config,
            v.operator_enabled,
            v.operator_model,
            v.operator_tool_ids,
            v.pipeline_ids,
            v.knowledge_source_ids,
            v.skill_names,
            v.voice_enabled,
            v.voice_reply_mode,
            v.trigger_config,
            v.created_by as version_created_by,
            a.created_by as agent_created_by`;


function readVoiceOfAgent(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  return clean === '' ? null : clean;
}


function mapAgentConfigRow(r: Row): PublishedAgentConfig {
  const cfg = (r.config ?? {}) as {
    rag_top_k?: unknown;
    rag_similarity_threshold?: unknown;
    mcp_externo_no_atendimento?: unknown;
    voz_voice_id?: unknown;
    aviso_de_handoff?: unknown;
    aviso_de_passagem?: unknown;
    handoff_notice?: unknown;
  };
  const ragTopK =
    typeof cfg.rag_top_k === 'number' &&
    Number.isInteger(cfg.rag_top_k) &&
    cfg.rag_top_k >= 1 &&
    cfg.rag_top_k <= 20
      ? cfg.rag_top_k
      : 5;
  const ragSimilarityThreshold =
    typeof cfg.rag_similarity_threshold === 'number' &&
    cfg.rag_similarity_threshold >= 0 &&
    cfg.rag_similarity_threshold <= 1
      ? cfg.rag_similarity_threshold
      :
        0.4;

  return {
    operationMode: r.operation_mode,
    pausedAt: r.paused_at,
    operationRevision: r.operation_revision,
    agentId: r.agent_id,
    versionId: r.version_id,
    agentName: r.agent_name,
    systemPrompt: r.system_prompt,
    provider: r.provider,
    model: r.model,
    credentialId: r.credential_id,

    reserveProvider: r.reserve_provider ?? null,
    reserveModel: r.reserve_model ?? null,
    maxSteps: r.max_steps,
    historyMessageWindow: r.history_message_window,
    historyTokenWindow: r.history_token_window,
    handoffKeywords: handoffKeywords(r.handoff_keywords),
    handoffToolEnabled: r.handoff_tool_enabled,
    handoffLegalEnabled: r.handoff_legal_enabled,
    proposalAiDraftEnabled: r.proposal_ai_draft_enabled,
    splitMessages: r.split_messages,
    splitMaxChars: r.split_max_chars,
    inboundDebounceMs: r.inbound_debounce_ms ?? null,
    replyMinIntervalMs: r.reply_min_interval_ms ?? null,
    multimodalInput: r.multimodal_input,


    imageVisionEnabled: r.image_vision_enabled ?? true,
    casesEnabled: r.cases_enabled,
    followup: normalizeFollowupFromDb(r.followup),
    toolIds: r.tool_ids ?? [],


    knowledgeSourceIds: r.knowledge_source_ids ?? [],


    knowledgeMode: readKnowledgeMode(r.config),
    skillNames: r.skill_names ?? null,
    activeKbVersionId: r.active_kb_version_id,
    ragTopK,
    ragSimilarityThreshold,


    operatorEnabled: r.operator_enabled ?? false,
    operatorModel: r.operator_model,


    operatorToolIds: r.operator_tool_ids ?? [],


    pipelineIds: r.pipeline_ids ?? [],


    janelaDeAtendimento: readCustomerServiceWindow(r.trigger_config),
    avisoForaDoHorario: readAfterHoursNoticeText(r.trigger_config),


    fraseDoAviso: readConfiguredNoticePhrase(r.config),
    avisoDeFeriadoForaDoHorario: readHolidayAfterHoursNoticeText(r.trigger_config),

    naoAtenderEmFeriadoNacional: readClosedOnNationalHoliday(r.trigger_config),

    mcpExternoNoAtendimento: cfg.mcp_externo_no_atendimento === true,


    filtroDePalavraChave: readKeywordFilter(r.trigger_config),
    versionCreatedBy: r.version_created_by,
    agentCreatedBy: r.agent_created_by,


    vozEnabled: r.voice_enabled ?? false,


    vozQuando:
      r.voice_reply_mode === 'never'
        ? 'nunca'
        : r.voice_reply_mode === 'always'
          ? 'sempre'
          : r.voice_reply_mode === 'on_request'
            ? 'quando_pede'
            : 'espelhar',


    publico: readTriggerAudience(r.trigger_config),


    vozVoiceId: readVoiceOfAgent(cfg.voz_voice_id),
  };
}


export type SelectionReason =

  | 'sem_agente'
  /** Nenhum candidato declarou público: o primeiro da ordem de sempre atende. */
  | 'primeiro_da_fila'
  /** Havia público e este foi o primeiro candidato que o contato cumpre. */
  | 'publico_liberou'
  /** Havia público e NENHUM candidato aceitou este contato. */
  | 'publico_barrou'
  /** Havia público e o chamador não trouxe o contato — a régua não foi aplicada. */
  | 'sem_contato';

export interface NumberChoice {
  config: PublishedAgentConfig | null;
  motivo: SelectionReason;

  rastro?: AudienceTrace;
}


export interface AudienceTraceCandidate {
  agentId: string;
  agentName: string;

  posicao: number;

  pausado: boolean;

  semPublico: boolean;

  decisao: AudienceDecision | null;
}


export interface AudienceTrace {

  contatoAvaliado: boolean;

  candidatos: AudienceTraceCandidate[];

  escolhidoAgentId: string | null;

  origem?: 'numero' | 'roteador';

  barrados?: number;

  motivo?: 'publico_barrou';
}


export async function chooseAgentForNumber(
  db: pg.Pool,
  organizationId: string,
  channelSessionId: string,
  contactId?: string | null,
): Promise<NumberChoice> {
  const { rows } = await db.query<Row>(
    `select ${SELECT_AGENT_CONFIG_COLUMNS}
     from ai_agents a
     join ai_agent_versions v on v.id = a.published_version_id
     where a.organization_id = $1
       and a.archived_at is null
       -- is_active é semântica do rag_bot legado; para mcp_agent "ativo" =
       -- published_version_id preenchido + não arquivado. Pausar NÃO despublica
       -- (grava só paused_at): o pausado vem aqui, e o turno sai no pausedAt.
       and v.status = 'published'
       and v.channel_session_id = $2
     -- Quem está NO AR vem antes de qualquer pausado: sem isto um pausado de
     -- prioridade maior calava o número inteiro, com outro agente publicado nele
     -- (produção, 2026-10-05). O pausado segue vindo quando é o único: null
     -- aqui vira o agente genérico, e pausar faria o número voltar a responder.
     order by (a.paused_at is not null) asc, a.priority desc, a.created_at asc`,
    [organizationId, channelSessionId],
  );


  const candidates = rows.map((r, position) => ({
    config: mapAgentConfigRow(r),
    publico: readTriggerAudience(r.trigger_config),
    posicao: position,


    pausado: r.paused_at != null,
  }));
  const first = candidates[0];
  if (first === undefined) return { config: null, motivo: 'sem_agente' };


  if (!candidates.some((c) => c.publico !== null)) {
    return { config: first.config, motivo: 'primeiro_da_fila' };
  }


  const decisions: Array<AudienceDecision | null> = candidates.map(() => null);
  const trace = (selectedAgentId: string | null, contactEvaluated: boolean): AudienceTrace => ({
    contatoAvaliado: contactEvaluated,
    escolhidoAgentId: selectedAgentId,
    candidatos: candidates.map((c, i) => ({
      agentId: c.config.agentId,
      agentName: c.config.agentName,
      posicao: c.posicao,
      pausado: c.pausado,
      semPublico: c.publico === null,
      decisao: decisions[i] ?? null,
    })),
  });



  if (contactId == null) {
    return { config: first.config, motivo: 'sem_contato', rastro: trace(null, false) };
  }


  const facts = await loadContactFacts(db, organizationId, contactId);
  for (const [i, candidate] of candidates.entries()) {
    if (candidate.publico !== null) {
      const decision = evaluateAudience(candidate.publico, facts);
      decisions[i] = decision;
      if (!decision.passa) continue;
    }
    return {
      config: candidate.config,
      motivo: 'publico_liberou',
      rastro: trace(candidate.config.agentId, true),
    };
  }
  return { config: null, motivo: 'publico_barrou', rastro: trace(null, true) };
}


export async function loadPublishedAgentConfig(
  db: pg.Pool,
  organizationId: string,
  channelSessionId: string,
  contactId?: string | null,
): Promise<PublishedAgentConfig | null> {
  return (await chooseAgentForNumber(db, organizationId, channelSessionId, contactId)).config;
}


export async function loadPublishedAgentConfigById(
  db: pg.Pool,
  organizationId: string,
  agentId: string,
): Promise<PublishedAgentConfig | null> {
  const { rows } = await db.query<Row>(
    `select ${SELECT_AGENT_CONFIG_COLUMNS}
     from ai_agents a
     join ai_agent_versions v on v.id = a.published_version_id
     where a.organization_id = $1
       and a.archived_at is null
       and v.status = 'published'
       and a.id = $2`,
    [organizationId, agentId],
  );
  const r = rows[0];
  if (r === undefined) return null;
  return mapAgentConfigRow(r);
}


export function agentLlmOverride(
  config: PublishedAgentConfig,
  fallbackOfModel?: { provider: string; model: string },
): {
  provider: string;
  credentialId: string | null;
  reservaDeModelo?: { provider: string; model: string };
} {
  return {
    provider: config.provider,
    credentialId: config.credentialId,
    ...(fallbackOfModel ? { reservaDeModelo: fallbackOfModel } : {}),
  };
}

/**
 * `ai_agent_versions.handoff_keywords` como `matchesHandoffKeyword` as espera:
 * minúsculas, sem espaço de borda, sem vazias.
 */
export function handoffKeywords(rawLocal: readonly string[] | null | undefined): string[] {
  return (rawLocal ?? []).map((k) => k.toLowerCase().trim()).filter((k) => k !== '');
}


export function matchesHandoffKeyword(signal: string, keywords: readonly string[]): boolean {
  if (keywords.length === 0) return false;
  const lower = signal.toLowerCase();
  return keywords.some((k) => lower.includes(k));
}

/** Exact authenticated version, including a draft: uses the production projection. */
export async function loadAgentVersionConfig(
  db: pg.Pool,
  organizationId: string,
  agentId: string,
  versionId: string,
): Promise<PublishedAgentConfig | null> {
  const { rows } = await db.query<Row>(
    `select ${SELECT_AGENT_CONFIG_COLUMNS} from ai_agents a
 join ai_agent_versions v on v.organization_id=a.organization_id and v.agent_id=a.id
 where a.organization_id=$1 and a.id=$2 and v.id=$3 and a.archived_at is null`,
    [organizationId, agentId, versionId],
  );
  return rows[0] ? mapAgentConfigRow(rows[0]) : null;
}

/** Read-only selection for assistance: honor an existing conversation owner. */
export async function loadConversationAgentConfig(
  pool: pg.Pool,
  organizationId: string,
  conversationId: string,
  channelId: string,
) {
  const { rows } = await pool.query<{ active_ai_agent_id: string | null; contact_id: string | null }>(
    'select active_ai_agent_id,contact_id from conversations where organization_id=$1 and id=$2 and channel_session_id=$3',
    [organizationId, conversationId, channelId],
  );
  return rows[0]?.active_ai_agent_id
    ? loadPublishedAgentConfigById(pool, organizationId, rows[0].active_ai_agent_id)
    :
      loadPublishedAgentConfig(pool, organizationId, channelId, rows[0]?.contact_id ?? null);
}
