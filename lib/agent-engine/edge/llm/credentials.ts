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


export interface LlmEdgeConfig {

  anthropicApiKey?: string;

  openaiApiKey?: string;

  openrouterApiKey?: string;

  cacheTtl?: CacheTtl;

  deepseekThinking?: RaciocinioDeepseek;

  esquemaSemPadrao?: boolean;

  budgetEnforcement?: ChaveDeOrcamento;
}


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
  const reasoning = env.DEEPSEEK_THINKING ?? 'provider';
  if (reasoning !== 'provider' && reasoning !== 'disabled') {
    throw new Error("invalid DEEPSEEK_THINKING — use 'provider' or 'disabled' (default provider)");
  }
  const withoutPattern = env.LLM_TOOL_SCHEMA_SEM_PADRAO;
  if (withoutPattern !== undefined && withoutPattern !== 'on' && withoutPattern !== 'off') {
    throw new Error("invalid LLM_TOOL_SCHEMA_SEM_PADRAO — use 'on' or 'off'");
  }
  return {
    ...(env.ANTHROPIC_API_KEY ? { anthropicApiKey: env.ANTHROPIC_API_KEY } : {}),
    ...(env.OPENAI_API_KEY ? { openaiApiKey: env.OPENAI_API_KEY } : {}),
    ...(env.OPENROUTER_API_KEY ? { openrouterApiKey: env.OPENROUTER_API_KEY } : {}),
    cacheTtl: ttl,
    deepseekThinking: reasoning,
    esquemaSemPadrao: withoutPattern === undefined ? ESQUEMA_SEM_PADRAO_PADRAO : withoutPattern === 'on',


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


export interface OrcamentoDaOrg {
  modo: ModoDeOrcamento;

  tetoCents: number;
  efetivoEm: Date | null;
  limiarPct: number;
}


export type OrigemDaChaveLlm = 'credencial_da_organizacao' | 'chave_da_instalacao';

export interface OrgLlmConfig {
  provider: string;

  apiKey: string;

  origemDaChave: OrigemDaChaveLlm;
  defaultModel: string | null;
  params: Record<string, unknown>;
  enabledModels: string[];
  orcamento: OrcamentoDaOrg;

  orcamentoIndisponivelPorque: string | null;

  baseUrl: string | null;
}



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


const CONFIG_WITH_BUDGET_SQL = `
  select o.settings->'llm'            as llm,
         b.monthly_limit_cents        as teto,
         b.enforcement_mode           as modo,
         b.enforcement_effective_at   as efetivo_em,
         b.alarm_threshold_pct        as limiar_pct
    from organizations o
    left join ai_budgets b on b.organization_id = o.id
   where o.id = $1`;


const LEGACY_CONFIG_SQL = `select settings->'llm' as llm from organizations where id = $1`;

interface ConfigRow {
  llm: unknown;
  teto?: number | string | null;
  modo?: string | null;
  efetivo_em?: Date | null;
  limiar_pct?: number | string | null;
}

const BUDGET_DISABLED: OrcamentoDaOrg = {
  modo: 'off',
  tetoCents: 0,
  efetivoEm: null,
  limiarPct: LIMIAR_PADRAO_PCT,
};


function databaseCause(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const text = err instanceof Error ? err.message : String(err);
  return `${typeof code === 'string' ? code : 'sem_sqlstate'}: ${text}`.slice(0, 300);
}

/**
 * Resolve a config LLM da org: knobs de organizations.settings->'llm' + credencial
 * BYOK mais recente ativa/validada de ai_provider_credentials (decifrada com …
 */

export interface LlmResolveOverride {
  provider?: string;
  credentialId?: string | null;

  reservaDeModelo?: { provider: string; model: string } | null;
}

export async function resolveOrgLlmConfig(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  organizationId: string,
  override?: LlmResolveOverride,
): Promise<OrgLlmConfig> {

  let rows: ConfigRow[];
  let budgetUnavailableBecause: string | null = null;
  try {
    ({ rows } = await db.query<ConfigRow>(CONFIG_WITH_BUDGET_SQL, [organizationId]));
  } catch (err) {
    budgetUnavailableBecause = databaseCause(err);
    ({ rows } = await db.query<ConfigRow>(LEGACY_CONFIG_SQL, [organizationId]));
  }
  if (rows.length === 0) {
    throw new Error('nonexistent organization while resolving the LLM config');
  }
  const row = rows[0];
  const settings = llmSettingsSchema.parse(row?.llm ?? {});
  const provider = override?.provider ?? settings.provider;



  const budget: OrcamentoDaOrg =
    budgetUnavailableBecause !== null
      ? BUDGET_DISABLED
      : {
          modo: normalizarModoDeOrcamento(row?.modo),
          tetoCents: Number(row?.teto ?? 0),
          efetivoEm: row?.efetivo_em ?? null,
          limiarPct: Number(row?.limiar_pct ?? LIMIAR_PADRAO_PCT),
        };


  if (provider === PROVEDOR_POR_ASSINATURA) {
    let tokens: TokensDoCodex | null = null;
    try {
      tokens = await lerLoginCodexRenovandoSeProxima({ admin: createAdminClient(), orgId: organizationId });
    } catch {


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
        orcamento: budget,
        orcamentoIndisponivelPorque: budgetUnavailableBecause,
      };
    }
    return resolveOrgLlmConfig(db, cfg, organizationId, {
      ...override,
      provider: PROVEDOR_DE_RESERVA_DA_ASSINATURA,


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


  let keyOrigin: OrigemDaChaveLlm;
  const cred = credRows[0];
  if (cred !== undefined) {
    apiKey = decryptKey({
      ciphertext: byteaToBuffer(cred.api_key_encrypted),
      iv: byteaToBuffer(cred.api_key_iv),
      tag: byteaToBuffer(cred.api_key_tag),
    });
    keyOrigin = 'credencial_da_organizacao';
  } else if (provider === 'anthropic' && cfg.anthropicApiKey) {
    apiKey = cfg.anthropicApiKey;
    keyOrigin = 'chave_da_instalacao';
  } else if (provider === 'openai' && cfg.openaiApiKey) {
    apiKey = cfg.openaiApiKey;
    keyOrigin = 'chave_da_instalacao';
  } else if (provider === 'openrouter' && cfg.openrouterApiKey) {
    apiKey = cfg.openrouterApiKey;
    keyOrigin = 'chave_da_instalacao';
  } else {
    throw new LlmNotConfiguredError();
  }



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
    origemDaChave: keyOrigin,
    defaultModel: settings.default_model ?? null,
    params: settings.params,
    enabledModels: settings.enabled_models,
    orcamento: budget,
    orcamentoIndisponivelPorque: budgetUnavailableBecause,
  };
}


export async function temChaveDeReserva(
  db: pg.Pool,
  cfg: LlmEdgeConfig,
  organizationId: string,
): Promise<boolean> {
  try {
    const fallback = await resolveOrgLlmConfig(db, cfg, organizationId, {
      provider: PROVEDOR_DE_RESERVA_DA_ASSINATURA,
      credentialId: null,
    });
    return fallback.apiKey.length > 0;
  } catch {
    return false;
  }
}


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
