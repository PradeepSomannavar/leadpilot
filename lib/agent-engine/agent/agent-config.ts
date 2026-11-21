/**
 * Config do agente por PONTEIRO PUBLICADO (Fase 2B da fusão) — a tela
 * app/app/ai/agents/[id] é a fonte de verdade da config do agente.
 */
import type pg from 'pg';

import { lerFraseDoAvisoConfigurada } from '@/lib/escalacao/frase-do-aviso-configurada';

import {
  lerFechadoEmFeriadoNacional,
  lerJanelaDeAtendimento,
  type JanelaDeAtendimento,
} from './janela-de-atendimento';
import {
  lerTextoDoAvisoDeFeriadoForaDoHorario,
  lerTextoDoAvisoForaDoHorario,
} from './aviso-fora-do-horario';
import { lerFiltroDePalavraChave } from './palavra-chave-do-gatilho';
import { lerModoDeConhecimento } from './modo-de-conhecimento';
import {
  avaliarPublico,
  carregarFatosDoContato,
  lerPublicoDoGatilho,
  type DecisaoDoPublico,
  type PublicoDoAgente,
} from './publico-do-gatilho';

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
  /**
   * A RESERVA DE MODELO (#4600): provedor e modelo para onde a chamada cai
   * quando o principal falha por cota (429), servidor (5xx) ou tempo esgotado. …
   */
  reserveProvider?: string | null;
  reserveModel?: string | null;
  maxSteps: number;
  historyMessageWindow: number;
  historyTokenWindow: number;
  handoffKeywords: string[];
  handoffToolEnabled: boolean;
  /**
   * A versão publicada passa a conversa para uma pessoa por ASSUNTO JURÍDICO
   * (#2097, #2156)? Coluna `ai_agent_versions.handoff_legal_enabled`, padrão …
   */
  handoffLegalEnabled?: boolean;
  proposalAiDraftEnabled: boolean;
  splitMessages: boolean;
  splitMaxChars: number;
  /** Janela de rajada inbound (ms) configurada na versão. `null` = usa a env. */
  inboundDebounceMs: number | null;
  /** Intervalo mínimo (ms) entre uma resposta da IA e a próxima à mesma conversa. `null` = sem intervalo. */
  replyMinIntervalMs: number | null;
  /** input multimodal (imagem/áudio/pdf) habilitado no turno (Onda 3). */
  multimodalInput: boolean;
  /**
   * O agente vê as fotos que o cliente envia (`ai_agent_versions.image_vision_enabled`,
   * migration 9108, padrão LIGADO).
   */
  imageVisionEnabled?: boolean;
  /** tools open_human_case/provide_case_update habilitadas no turno (spec 15). */
  casesEnabled: boolean;
  /** JSON versionado com `followup.callback_enabled` e os fluxos normais. */
  followup?: unknown;
  /** tool_ids do catálogo MCP habilitadas na tela (2B-tools). */
  toolIds: string[];
  /**
   * Materiais que ESTE agente consulta (`ai_agent_versions.knowledge_source_ids`).
   * Vazio = NENHUM: a ferramenta de busca some do turno.
   */
  knowledgeSourceIds: string[];
  /** Skills que ESTE agente usa (`ai_agent_versions.skill_names`, migration 9107). */
  skillNames: string[] | null;
  /**
   * Como o agente lê a base de conhecimento (#4133), de `ai_agents.config`:
   * `busca` (default, o caminho de sempre:
   */
  knowledgeMode?: 'busca' | 'leitura_direta';
  /** LEGADO: a KB ativa do agente (`ai_agents.active_kb_version_id`). */
  activeKbVersionId: string | null;
  /** knobs de RAG do ai_agents.config (defaults calibrados na 0097: 5 / 0.40). */
  ragTopK: number;
  ragSimilarityThreshold: number;
  /** O papel OPERADOR está ligado nesta versão (spec 16 §3.2)? */
  operatorEnabled: boolean;
  /** modelo do papel Operador. `null` = herda `model` (o do Conversador). */
  operatorModel: string | null;
  /**
   * Capacidades do papel Operador — INDEPENDENTES de `toolIds` (do Conversador).
   * Vazio = o papel roda sem mão, que é estado legítimo e observável:
   */
  operatorToolIds: string[];
  /**
   * Funis em que o agente pode ESCREVER (spec 17 passo 3). Vazio = NENHUM.
   * Lido pelo gate em `lib/leads/escopo-de-funil.ts`.
   */
  pipelineIds: string[];
  /**
   * Horário de funcionamento declarado na tela (`trigger_config.filters.business_hours`).
   * `null` = atende a qualquer hora.
   */
  janelaDeAtendimento: JanelaDeAtendimento | null;
  /**
   * Filtro "Só responder quando a mensagem falar de algo específico"
   * (`trigger_config.filters.keyword_regex`, #2679).
   */
  filtroDePalavraChave?: RegExp | null;
  /**
   * Texto do aviso de fora do horário (#1926), lido do mesmo `trigger_config`
   * (`filters.business_hours.notice`). `null` = sem aviso configurado:
   */
  avisoForaDoHorario?: string | null;
  /**
   * A frase que o cliente lê quando a IA sai de campo (#3725), escrita pelo
   * tenant em `ai_agents.config.aviso_de_handoff`.
   */
  fraseDoAviso?: string | null;
  /**
   * Texto do aviso de FERIADO NACIONAL (#3877), da chave irmã
   * `filters.business_hours.notice_feriado`.
   */
  avisoDeFeriadoForaDoHorario?: string | null;
  /**
   * "Não atender em feriado nacional" (#3877, doc 316 A), da chave irmã
   * `filters.business_hours.fechado_em_feriado_nacional`.
   */
  naoAtenderEmFeriadoNacional?: boolean;
  /**
   * `ai_agents.config.mcp_externo_no_atendimento` (#2147): o servidor MCP
   * externo também carrega em turno com contato, com a identidade dele em …
   */
  mcpExternoNoAtendimento?: boolean;
  /** criadores (p/ mint do token efêmero de audit — padrão do runtime nativo). */
  versionCreatedBy: string | null;
  agentCreatedBy: string | null;
  /**
   * A resposta pode saír como nota de voz nesta versão (Fase 6b do plano de
   * voz).
   */
  vozEnabled: boolean;
  /** `'nunca' | 'espelhar' | 'sempre' | 'quando_pede'` — decidido em `voz-do-turno.ts`. */
  vozQuando: 'nunca' | 'espelhar' | 'sempre' | 'quando_pede';
  /**
   * O PÚBLICO que a versão declara no `trigger_config` (#3722, fatia 2).
   * `null`/ausente = atende todo mundo.
   */
  publico?: PublicoDoAgente | null;
  /**
   * A voz PRÓPRIA deste agente (`ai_agents.config.voz_voice_id`, #4228), em
   * `voice_id` do ElevenLabs.
   */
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
  voz_enabled: boolean | null;
  voz_quando: string | null;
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
            v.voz_enabled,
            v.voz_quando,
            v.trigger_config,
            v.created_by as version_created_by,
            a.created_by as agent_created_by`;

/** `config.voz_voice_id` como o turno precisa: string não vazia, ou `null` (= herda). */
function lerVozDoAgente(bruto: unknown): string | null {
  if (typeof bruto !== 'string') return null;
  const limpo = bruto.trim();
  return limpo === '' ? null : limpo;
}

/** Mapeamento Row (snake_case do banco) → PublishedAgentConfig, compartilhado
 * pelas duas variantes de loader (por channel_session e por agent id). */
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
      : // 0.40 e nao 0.72: o valor foi CALIBRADO com medicao na migration 0097 (pergunta literal 0.849, parafrase 0.49-0.65, irrelevante 0.27).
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
    // Nulos por padrão no banco: sem reserva configurada não há degrau nenhum.
    reserveProvider: r.reserve_provider ?? null,
    reserveModel: r.reserve_model ?? null,
    maxSteps: r.max_steps,
    historyMessageWindow: r.history_message_window,
    historyTokenWindow: r.history_token_window,
    handoffKeywords: palavrasDePassagem(r.handoff_keywords),
    handoffToolEnabled: r.handoff_tool_enabled,
    handoffLegalEnabled: r.handoff_legal_enabled,
    proposalAiDraftEnabled: r.proposal_ai_draft_enabled,
    splitMessages: r.split_messages,
    splitMaxChars: r.split_max_chars,
    inboundDebounceMs: r.inbound_debounce_ms ?? null,
    replyMinIntervalMs: r.reply_min_interval_ms ?? null,
    multimodalInput: r.multimodal_input,
    // `?? true`: só tipagem — a coluna é NOT NULL default true, e quem a garante
    // num clone é a ORDEM do `update.sh` (baseline antes da imagem nova), como …
    imageVisionEnabled: r.image_vision_enabled ?? true,
    casesEnabled: r.cases_enabled,
    followup: r.followup,
    toolIds: r.tool_ids ?? [],
    // `?? []` cobre o clone sem a 0181: sem a coluna, o agente cai no ponteiro
    // legado abaixo em vez de ficar sem material nenhum.
    knowledgeSourceIds: r.knowledge_source_ids ?? [],
    // `?? 'busca'` (dentro de `lerModoDeConhecimento`): o modo novo (#4133) não
    // se liga por acidente — config ausente/torta mantém o caminho de sempre.
    knowledgeMode: lerModoDeConhecimento(r.config),
    skillNames: r.skill_names ?? null,
    activeKbVersionId: r.active_kb_version_id,
    ragTopK,
    ragSimilarityThreshold,
    // `?? false` cobre o clone que ainda não aplicou a 0111: coluna ausente vem
    // como null/undefined, e a direção segura é o papel DESLIGADO — nunca gastar …
    operatorEnabled: r.operator_enabled ?? false,
    operatorModel: r.operator_model,
    // `?? []` cobre o clone sem a 0112: sem coluna, o papel roda sem mão em vez
    // de herdar a lista do Conversador — a direção segura é agir de menos.
    operatorToolIds: r.operator_tool_ids ?? [],
    // `?? []` = NENHUM funil. O clone que ainda não aplicou a 0125 nasce
    // fechado — a direção segura é agir de menos (mesma decisão da linha acima).
    pipelineIds: r.pipeline_ids ?? [],
    // Leitura DEFENSIVA e que falha ABERTA: jsonb livre com shape estranho vira
    // `null` (sem janela ⇒ atende sempre), nunca uma mordaça acidental.
    janelaDeAtendimento: lerJanelaDeAtendimento(r.trigger_config),
    avisoForaDoHorario: lerTextoDoAvisoForaDoHorario(r.trigger_config),
    // #3725: `null` = sem frase própria, sai o padrão do produto. A leitura
    // valida tamanho e conteúdo (ver `frase-do-aviso-configurada.ts`).
    fraseDoAviso: lerFraseDoAvisoConfigurada(r.config),
    avisoDeFeriadoForaDoHorario: lerTextoDoAvisoDeFeriadoForaDoHorario(r.trigger_config),
    // `=== true` lá dentro: ausente/outro tipo é DESLIGADA (feriado = dia comum).
    naoAtenderEmFeriadoNacional: lerFechadoEmFeriadoNacional(r.trigger_config),
    // `=== true`: jsonb ausente ou com outro tipo é DESLIGADO, o lado seguro.
    mcpExternoNoAtendimento: cfg.mcp_externo_no_atendimento === true,
    // Mesma leitura defensiva da linha acima: regex torta/valor vazio ⇒ `null`
    // (sem filtro ⇒ entra em tudo), nunca uma mordaça acidental (#2679).
    filtroDePalavraChave: lerFiltroDePalavraChave(r.trigger_config),
    versionCreatedBy: r.version_created_by,
    agentCreatedBy: r.agent_created_by,
    // `?? false`: mesma direção segura de `operatorEnabled` — gasto novo nasce
    // desligado, nunca ligado por acidente.
    vozEnabled: r.voz_enabled ?? false,
    // `?? 'espelhar'` é o default do BANCO, repetido aqui só por simetria com
    // o resto do mapeamento — nunca deveria faltar (coluna NOT NULL), e um …
    vozQuando:
      r.voz_quando === 'nunca' ||
      r.voz_quando === 'sempre' ||
      r.voz_quando === 'quando_pede'
        ? r.voz_quando
        : 'espelhar',
    // Mesma leitura defensiva de `janelaDeAtendimento`: lista torta ⇒ `null`
    // (atende todo mundo), nunca uma mordaça acidental.
    publico: lerPublicoDoGatilho(r.trigger_config),
    // Leitura defensiva: jsonb livre. Texto vazio/espaço, número ou objeto ⇒
    // `null` (herda a voz da organização), nunca um id torto indo à ElevenLabs.
    vozVoiceId: lerVozDoAgente(cfg.voz_voice_id),
  };
}

/** Por que a seleção devolveu este agente (ou nenhum). Vai para o log do turno. */
export type MotivoDaEscolha =
  /** Nenhum agente publicado neste número. */
  | 'sem_agente'
  /** Nenhum candidato declarou público: o primeiro da ordem de sempre atende. */
  | 'primeiro_da_fila'
  /** Havia público e este foi o primeiro candidato que o contato cumpre. */
  | 'publico_liberou'
  /** Havia público e NENHUM candidato aceitou este contato. */
  | 'publico_barrou'
  /** Havia público e o chamador não trouxe o contato — a régua não foi aplicada. */
  | 'sem_contato';

export interface EscolhaDoNumero {
  config: PublishedAgentConfig | null;
  motivo: MotivoDaEscolha;
  /**
   * QUEM foi considerado e a decisão de cada um (#3722). Só existe quando
   * algum candidato declarou público — quem não usa o recurso não ganha rastro …
   */
  rastro?: RastroDoPublico;
}

/** Um candidato no rastro: quem entrou na fila e o que a régua disse dele. */
export interface CandidatoNoRastroDoPublico {
  agentId: string;
  agentName: string;
  /** Posição na ordem de precedência (0 = o primeiro da fila de sempre). */
  posicao: number;
  /** `true` = pausado, que vem por último na ordem. */
  pausado: boolean;
  /**
   * `true` = este agente NÃO declarou público: atende qualquer contato e a
   * régua não o avalia.
   */
  semPublico: boolean;
  /**
   * A decisão da régua. `null` em dois casos, ambos com `semPublico`
   * desambiguando:
   */
  decisao: DecisaoDoPublico | null;
}

/** O rastro da decisão do público em UM turno. */
export interface RastroDoPublico {
  /** `false` = o chamador não trouxe contato: a régua NÃO foi aplicada. */
  contatoAvaliado: boolean;
  /** A fila inteira, na ordem de precedência, com a decisão de cada um. */
  candidatos: CandidatoNoRastroDoPublico[];
  /** Quem ganhou. `null` = o público barrou todo mundo (silêncio). */
  escolhidoAgentId: string | null;
  /**
   * De ONDE veio a fila (#3722, fatia 2). Ausente/`'numero'` = a seleção do
   * agente do número (fatia 1), comportamento e formato de antes.
   */
  origem?: 'numero' | 'roteador';
  /** Quantos candidatos (membros e, quando avaliado, o fallback) o público barrou. */
  barrados?: number;
  /** Por que o turno ficou sem agente, quando foi o público. */
  motivo?: 'publico_barrou';
}

/** QUAL agente do número atende este contato — o ponto único da escolha (#3722). */
export async function escolherAgenteDoNumero(
  db: pg.Pool,
  organizationId: string,
  channelSessionId: string,
  contactId?: string | null,
): Promise<EscolhaDoNumero> {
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
  // O público (#3722) é lido da linha crua, ao lado da config: quem o consome é
  // só esta seleção, então ele não entra em `PublishedAgentConfig` (o turno não …
  const candidatos = rows.map((r, posicao) => ({
    config: mapAgentConfigRow(r),
    publico: lerPublicoDoGatilho(r.trigger_config),
    posicao,
    // `!= null` cobre o fixture sem a coluna e o NULL do banco: pausado é
    // "tem data", não "a chave existe".
    pausado: r.paused_at != null,
  }));
  const primeiro = candidatos[0];
  if (primeiro === undefined) return { config: null, motivo: 'sem_agente' };

  // Ninguém declarou público: comportamento de antes, sem tocar em `contacts`.
  if (!candidatos.some((c) => c.publico !== null)) {
    return { config: primeiro.config, motivo: 'primeiro_da_fila' };
  }

  // A decisão de cada candidato, preenchida conforme a régua julga.
  const decisoes: Array<DecisaoDoPublico | null> = candidatos.map(() => null);
  const rastro = (escolhidoAgentId: string | null, contatoAvaliado: boolean): RastroDoPublico => ({
    contatoAvaliado,
    escolhidoAgentId,
    candidatos: candidatos.map((c, i) => ({
      agentId: c.config.agentId,
      agentName: c.config.agentName,
      posicao: c.posicao,
      pausado: c.pausado,
      semPublico: c.publico === null,
      decisao: decisoes[i] ?? null,
    })),
  });

  // Público configurado mas sem contato no chamador: a régua não pode ser
  // aplicada, e chutar "barrou" calaria o número por um erro de fiação.
  if (contactId == null) {
    return { config: primeiro.config, motivo: 'sem_contato', rastro: rastro(null, false) };
  }

  // Erro de leitura sobe de propósito: a fila re-tenta o job.
  const fatos = await carregarFatosDoContato(db, organizationId, contactId);
  for (const [i, candidato] of candidatos.entries()) {
    if (candidato.publico !== null) {
      const decisao = avaliarPublico(candidato.publico, fatos);
      decisoes[i] = decisao;
      if (!decisao.passa) continue;
    }
    return {
      config: candidato.config,
      motivo: 'publico_liberou',
      rastro: rastro(candidato.config.agentId, true),
    };
  }
  return { config: null, motivo: 'publico_barrou', rastro: rastro(null, true) };
}

/** Agente publicado do número, ou `null`. */
export async function loadPublishedAgentConfig(
  db: pg.Pool,
  organizationId: string,
  channelSessionId: string,
  contactId?: string | null,
): Promise<PublishedAgentConfig | null> {
  return (await escolherAgenteDoNumero(db, organizationId, channelSessionId, contactId)).config;
}

/**
 * Variante por agent_id — usada pelo Intent Router (Fase 3): membros de
 * router (`ai_router_members.agent_id`) apontam pro agente diretamente, sem …
 */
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

/**
 * O override que o turno passa ao seam, montado num lugar só (#4600): provedor,
 * credencial e — quando CONFIGURADA — a reserva de modelo da versão publicada.
 */
export function overrideLlmDoAgente(
  config: PublishedAgentConfig,
  reservaDeModelo?: { provider: string; model: string },
): {
  provider: string;
  credentialId: string | null;
  reservaDeModelo?: { provider: string; model: string };
} {
  return {
    provider: config.provider,
    credentialId: config.credentialId,
    ...(reservaDeModelo ? { reservaDeModelo } : {}),
  };
}

/**
 * `ai_agent_versions.handoff_keywords` como `matchesHandoffKeyword` as espera:
 * minúsculas, sem espaço de borda, sem vazias.
 */
export function palavrasDePassagem(brutas: readonly string[] | null | undefined): string[] {
  return (brutas ?? []).map((k) => k.toLowerCase().trim()).filter((k) => k !== '');
}

/**
 * Detecção de handoff por keywords CONFIGURADAS na tela (soma-se à detecção
 * determinística regex do engine — nunca a substitui).
 */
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
    : // #3722: o público do agente do número é do CONTATO desta conversa.
      loadPublishedAgentConfig(pool, organizationId, channelId, rows[0]?.contact_id ?? null);
}
