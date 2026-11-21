/**
 * Config LLM por org, pós-fusão (PORT-NOTES): a credencial BYOK vive em
 * `ai_provider_credentials` do CRM (AES-256-GCM via lib/crypto/aes_gcm — colunas …
 */
import type pg from 'pg';

import { lerLoginCodexRenovandoSeProxima } from '@/lib/ai/credenciais/login-codex';
import { PROVEDOR_POR_ASSINATURA } from '@/lib/ai/pontos/provedores';
import { PROVEDOR_DE_RESERVA_DA_ASSINATURA } from '@/lib/ai/pontos/reserva-da-assinatura';
import type { TokensDoCodex } from '@/lib/ai/pontos/pkce-da-assinatura';
import { z } from 'zod';

import { byteaToBuffer, decryptKey } from '@/lib/crypto/aes_gcm';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  LIMIAR_PADRAO_PCT,
  normalizarChaveDeOrcamento,
  normalizarModoDeOrcamento,
  type ChaveDeOrcamento,
  type ModoDeOrcamento,
} from './orcamento';
import type { RaciocinioDeepseek } from './providers';
import { ESQUEMA_SEM_PADRAO_PADRAO, type CacheTtl } from './stable-prefix';

/** Config da camada LLM montada do env validado (padrão crmEdgeConfigFromEnv). */
export interface LlmEdgeConfig {
  /** chave de plataforma (fallback quando a org não tem BYOK). Opcional no boot. */
  anthropicApiKey?: string;
  /**
   * Mesma ideia para OpenAI. Existia só a da Anthropic, e isso quebrava a
   * transcrição de áudio:
   */
  openaiApiKey?: string;
  /**
   * Mesma ideia para a OpenRouter — e o buraco era pior, porque o instalador
   * passou a OFERECER OpenRouter como primeira opção.
   */
  openrouterApiKey?: string;
  /**
   * TTL do prefixo estável de cache (knob LLM_CACHE_TTL). Opcional para quem
   * monta a config na mão (testes) — o seam aplica a doutrina '1h' quando ausente.
   */
  cacheTtl?: CacheTtl;
  /**
   * Toggle do raciocínio (thinking) da DeepSeek — knob DEEPSEEK_THINKING.
   * Ausente = `'provider'`: o provedor decide (raciocínio LIGADO).
   */
  deepseekThinking?: RaciocinioDeepseek;
  /**
   * Knob LLM_TOOL_SCHEMA_SEM_PADRAO: tira o `pattern` que só repete o `format`
   * do esquema das ferramentas no fio.
   */
  esquemaSemPadrao?: boolean;
  /**
   * `AI_BUDGET_ENFORCEMENT` já normalizado — o kill switch do operador da
   * instalação. Ausente = `'on'`, e `'on'` NÃO LIGA NADA:
   */
  budgetEnforcement?: ChaveDeOrcamento;
}

/**
 * ⚠️ `OPENAI_API_KEY` entra aqui, e não entrava antes — o campo `openaiApiKey`
 * existia no tipo e era lido em `resolveOrgLlmConfig`, mas NENHUM caminho do …
 */
export function llmEdgeConfigFromEnv(env: {
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  LLM_CACHE_TTL?: string;
  AI_BUDGET_ENFORCEMENT?: string;
  DEEPSEEK_THINKING?: string;
  LLM_TOOL_SCHEMA_SEM_PADRAO?: string;
}): LlmEdgeConfig {
  const ttl = env.LLM_CACHE_TTL ?? '1h';
  if (ttl !== '5m' && ttl !== '1h') {
    throw new Error("invalid LLM_CACHE_TTL — use '5m' or '1h' (default 1h)");
  }
  const raciocinio = env.DEEPSEEK_THINKING ?? 'provider';
  if (raciocinio !== 'provider' && raciocinio !== 'disabled') {
    throw new Error("invalid DEEPSEEK_THINKING — use 'provider' or 'disabled' (default provider)");
  }
  const semPadrao = env.LLM_TOOL_SCHEMA_SEM_PADRAO;
  if (semPadrao !== undefined && semPadrao !== 'on' && semPadrao !== 'off') {
    throw new Error("invalid LLM_TOOL_SCHEMA_SEM_PADRAO — use 'on' or 'off'");
  }
  return {
    ...(env.ANTHROPIC_API_KEY ? { anthropicApiKey: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_API_KEY ? { openaiApiKey: env.OPENAI_API_KEY } : {}),
    ...(env.OPENROUTER_API_KEY ? { openrouterApiKey: env.OPENROUTER_API_KEY } : {}),
    cacheTtl: ttl,
    deepseekThinking: raciocinio,
    esquemaSemPadrao: semPadrao === undefined ? ESQUEMA_SEM_PADRAO_PADRAO : semPadrao === 'on',
    // Sem `if` de valor vazio, ao contrário das chaves acima: aqui o ausente
    // TEM um significado ('on'), e o normalizador é quem o dá.
    budgetEnforcement: normalizarChaveDeOrcamento(env.AI_BUDGET_ENFORCEMENT),
  };
}

/** Org sem credencial LLM utilizável — erro tipado, mensagem sem valores (credencial fora). */
export class LlmNotConfiguredError extends Error {
  override readonly name = 'llm_not_configured';
  constructor() {
    super(
      'org without a usable LLM credential — add an active/validated BYOK key in ai_provider_credentials or set ANTHROPIC_API_KEY / OPENAI_API_KEY (platform fallback, depending on the model\'s provider)',
    );
  }
}

/** O teto da organização, como o resolvedor o leu. É o ESTADO, nunca a decisão: */
export interface OrcamentoDaOrg {
  modo: ModoDeOrcamento;
  /** `ai_budgets.monthly_limit_cents` — centavo de DÓLAR (ver `pricing.ts`). */
  tetoCents: number;
  efetivoEm: Date | null;
  limiarPct: number;
}

/**
 * De QUEM é a chave que o resolvedor devolveu. Mesmo vocabulário de
 * `lib/ai/embeddings/chave.ts`, que responde a mesma pergunta para embedding.
 */
export type OrigemDaChaveLlm = 'credencial_da_organizacao' | 'chave_da_instalacao';

export interface OrgLlmConfig {
  provider: string;
  /** plaintext decifrado — existe só em memória, jamais logado/persistido */
  apiKey: string;
  /**
   * `chave_da_instalacao` = a organização não tinha credencial ativa e validada
   * para o provedor (ou a escolhida foi revogada) e a escada caiu no `.env` …
   */
  origemDaChave: OrigemDaChaveLlm;
  defaultModel: string | null;
  params: Record<string, unknown>;
  enabledModels: string[];
  orcamento: OrcamentoDaOrg;
  /**
   * `null` = a leitura do orçamento foi normal. Não-nulo = a causa, já pronta
   * para log, de o resolvedor ter caído na query legada.
   */
  orcamentoIndisponivelPorque: string | null;
  /**
   * O endereço da PRÓPRIA credencial, e só o provedor personalizado (#1642) tem
   * um (`ai_provider_credentials.base_url`). `null` nos nativos:
   */
  baseUrl: string | null;
}

// Leitura DEFENSIVA de organizations.settings->'llm' (jsonb livre): campo com
// shape errado cai no default, nunca derruba o turno.
const llmSettingsSchema = z
  .object({
    provider: z.string().min(1).catch('anthropic'),
    default_model: z.string().min(1).nullable().catch(null),
    params: z.record(z.string(), z.unknown()).catch({}),
    enabled_models: z.array(z.string()).catch([]),
  })
  .passthrough()
  .catch({
    provider: 'anthropic',
    default_model: null,
    params: {},
    enabled_models: [],
  });

/**
 * A leitura em UMA ida ao banco: os knobs de jsonb e o teto, `left join` na PK
 * de uma tabela de uma linha por organização — o mesmo round-trip que a query …
 */
const SQL_CONFIG_COM_ORCAMENTO = `
  select o.settings->'llm'            as llm,
         b.monthly_limit_cents        as teto,
         b.enforcement_mode           as modo,
         b.enforcement_effective_at   as efetivo_em,
         b.alarm_threshold_pct        as limiar_pct
    from organizations o
    left join ai_budgets b on b.organization_id = o.id
   where o.id = $1`;

/** A query de antes da 0159 — a rede quando o schema do clone está atrasado. */
const SQL_CONFIG_LEGADO = `select settings->'llm' as llm from organizations where id = $1`;

interface LinhaDeConfig {
  llm: unknown;
  teto?: number | string | null;
  modo?: string | null;
  efetivo_em?: Date | null;
  limiar_pct?: number | string | null;
}

const ORCAMENTO_DESLIGADO: OrcamentoDaOrg = {
  modo: 'off',
  tetoCents: 0,
  efetivoEm: null,
  limiarPct: LIMIAR_PADRAO_PCT,
};

/**
 * O erro do Postgres em uma linha, para log. Leva o SQLSTATE porque é ele que
 * separa "o clone não aplicou o apêndice" (`42703`) de "o banco caiu" — e a …
 */
function causaDoBanco(err: unknown): string {
  const codigo = (err as { code?: unknown } | null)?.code;
  const texto = err instanceof Error ? err.message : String(err);
  return `${typeof codigo === 'string' ? codigo : 'sem_sqlstate'}: ${texto}`.slice(0, 300);
}

/**
 * Resolve a config LLM da org: knobs de organizations.settings->'llm' + credencial
 * BYOK mais recente ativa/validada de ai_provider_credentials (decifrada com …
 */
/**
 * Override por-turno vindo da versão PUBLICADA do agente (Fase 2B): a tela
 * escolhe provider e credencial ESPECÍFICA;
 */
export interface LlmResolveOverride {
  provider?: string;
  credentialId?: string | null;
  /**
   * A RESERVA DE MODELO que a versão publicada do agente aponta (#4600), de
   * QUALQUER provedor cadastrado. Opcional e ausente por padrão:
   */
  reservaDeModelo?: { provider: string; model: string } | null;
}

export async function resolveOrgLlmConfig(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  organizationId: string,
  override?: LlmResolveOverride,
): Promise<OrgLlmConfig> {
  // ⚠️ O RESOLVEDOR NUNCA LANÇA POR SCHEMA DESATUALIZADO.
  let rows: LinhaDeConfig[];
  let orcamentoIndisponivelPorque: string | null = null;
  try {
    ({ rows } = await db.query<LinhaDeConfig>(SQL_CONFIG_COM_ORCAMENTO, [organizationId]));
  } catch (err) {
    orcamentoIndisponivelPorque = causaDoBanco(err);
    ({ rows } = await db.query<LinhaDeConfig>(SQL_CONFIG_LEGADO, [organizationId]));
  }
  if (rows.length === 0) {
    throw new Error('nonexistent organization while resolving the LLM config');
  }
  const linha = rows[0];
  const settings = llmSettingsSchema.parse(linha?.llm ?? {});
  const provider = override?.provider ?? settings.provider;

  // Organização sem linha em `ai_budgets` cai aqui com tudo nulo, e o
  // normalizador resolve `modo` para 'off'.
  const orcamento: OrcamentoDaOrg =
    orcamentoIndisponivelPorque !== null
      ? ORCAMENTO_DESLIGADO
      : {
          modo: normalizarModoDeOrcamento(linha?.modo),
          tetoCents: Number(linha?.teto ?? 0),
          efetivoEm: linha?.efetivo_em ?? null,
          limiarPct: Number(linha?.limiar_pct ?? LIMIAR_PADRAO_PCT),
        };

  // ═══ A ASSINATURA NÃO TEM CHAVE — E CAI SOZINHA NA QUE TEM (#1639) ═══
  if (provider === PROVEDOR_POR_ASSINATURA) {
    let tokens: TokensDoCodex | null = null;
    try {
      tokens = await lerLoginCodexRenovandoSeProxima({ admin: createAdminClient(), orgId: organizationId });
    } catch {
      // "Resolvedor nunca lança": se o Supabase não responder, a assinatura
      // está indisponível — e indisponível é justamente o caso que a reserva …
      tokens = null;
    }
    if (tokens !== null) {
      return {
        provider,
        apiKey: tokens.access_token,
        baseUrl: null,
        origemDaChave: 'credencial_da_organizacao',
        defaultModel: settings.default_model ?? null,
        params: settings.params,
        enabledModels: settings.enabled_models,
        orcamento,
        orcamentoIndisponivelPorque,
      };
    }
    return resolveOrgLlmConfig(db, cfg, organizationId, {
      ...override,
      provider: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
      // A reserva é a chave da EMPRESA (ou a da instalação), nunca a linha do
      // login:
      credentialId: null,
    });
  }

  // Credencial: a ESCOLHIDA na versão publicada quando houver (ainda exigindo
  // ativa+validada — publish valida, mas a credencial pode ser revogada depois) …
  const { rows: credRows } = override?.credentialId
    ? await db.query<{
        id: string;
        api_key_encrypted: unknown;
        api_key_iv: unknown;
        api_key_tag: unknown;
      }>(
        // O CAMPO POR credentialId (#1672, item 9): a busca filtrava só por
        // empresa + id, SEM `provider`.
        `select id, api_key_encrypted, api_key_iv, api_key_tag
         from ai_provider_credentials
         where organization_id = $1 and id = $2
           and provider <> '${PROVEDOR_POR_ASSINATURA}'
           and is_active and validated_at is not null
         limit 1`,
        [organizationId, override.credentialId],
      )
    : await db.query<{
        id: string;
        api_key_encrypted: unknown;
        api_key_iv: unknown;
        api_key_tag: unknown;
      }>(
        // Mesma recusa do caminho de cima, pela outra porta (#1672, item 9):
        `select id, api_key_encrypted, api_key_iv, api_key_tag
         from ai_provider_credentials
         where organization_id = $1 and provider = $2
           and provider <> '${PROVEDOR_POR_ASSINATURA}'
           and is_active and validated_at is not null
         order by created_at desc
         limit 1`,
        [organizationId, provider],
      );

  let apiKey: string;
  // Atribuída junto com a chave, em cada degrau: a origem é um fato de QUAL
  // ramo escolheu a chave, e só este ponto sabe isso sem adivinhar.
  let origemDaChave: OrigemDaChaveLlm;
  const cred = credRows[0];
  if (cred !== undefined) {
    apiKey = decryptKey({
      ciphertext: byteaToBuffer(cred.api_key_encrypted),
      iv: byteaToBuffer(cred.api_key_iv),
      tag: byteaToBuffer(cred.api_key_tag),
    });
    origemDaChave = 'credencial_da_organizacao';
  } else if (provider === 'anthropic' && cfg.anthropicApiKey) {
    apiKey = cfg.anthropicApiKey;
    origemDaChave = 'chave_da_instalacao';
  } else if (provider === 'openai' && cfg.openaiApiKey) {
    apiKey = cfg.openaiApiKey;
    origemDaChave = 'chave_da_instalacao';
  } else if (provider === 'openrouter' && cfg.openrouterApiKey) {
    apiKey = cfg.openrouterApiKey;
    origemDaChave = 'chave_da_instalacao';
  } else {
    throw new LlmNotConfiguredError();
  }

  // O ENDEREÇO do provedor personalizado (#1642), na mesma linha da chave que
  // acima. Query separada e condicionada ao provider:
  let baseUrl: string | null = null;
  if (provider === "custom" && cred !== undefined) {
    try {
      const { rows: urlRows } = await db.query<{ base_url: string | null }>(
        `select base_url from ai_provider_credentials where id = $1 and organization_id = $2 limit 1`,
        [cred.id, organizationId],
      );
      baseUrl = urlRows[0]?.base_url ?? null;
    } catch {
      baseUrl = null;
    }
  }

  return {
    provider,
    apiKey,
    baseUrl,
    origemDaChave,
    defaultModel: settings.default_model ?? null,
    params: settings.params,
    enabledModels: settings.enabled_models,
    orcamento,
    orcamentoIndisponivelPorque,
  };
}

/**
 * A EMPRESA TEM CHAVE DE RESERVA? — o `temChaveDeReserva` da política da queda
 * (`decidirQuedaDoProvedor`), respondido pela própria escada de resolução em …
 */
export async function temChaveDeReserva(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  organizationId: string,
): Promise<boolean> {
  try {
    const reserva = await resolveOrgLlmConfig(db, cfg, organizationId, {
      provider: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
      credentialId: null,
    });
    return reserva.apiKey.length > 0;
  } catch {
    return false;
  }
}

/**
 * A empresa tem a IA de sempre? A MESMA pergunta que a chamada dela faz antes de
 * sair (`runModelCall` começa por `resolveOrgLlmConfig`):
 */
export async function temIaDeSempre(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  organizationId: string,
  provider?: string | null,
): Promise<boolean> {
  try {
    await resolveOrgLlmConfig(db, cfg, organizationId, provider ? { provider } : undefined);
    return true;
  } catch {
    return false;
  }
}
