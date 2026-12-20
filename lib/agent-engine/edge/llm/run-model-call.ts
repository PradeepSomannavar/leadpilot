import { guardServiceTools } from "@/lib/customer-service/fronteira-server";

import { createHash } from 'node:crypto';

import { generateText, stepCountIs, streamText, type ModelMessage, type StopCondition, type ToolSet } from 'ai';
import type pg from 'pg';
import { z } from 'zod';

import { SUBSCRIPTION_PROVIDER } from '@/lib/ai/points/providers';
import { callWithSingleRetryOn401 } from '@/lib/ai/points/subscription-renewal';
import { syncSubscriptionNotice } from '@/lib/ai/credentials/subscription-notice';
import { renewSubscriptionOnTurn, readCodexLogin } from '@/lib/ai/credentials/login-codex';
import { createAdminClient } from '@/lib/supabase/admin';
import { POINT_BY_ID } from '@/lib/ai/points/record';

import { InvalidProviderModelPairError, validateProviderModelPair } from '@/lib/ai/pair-provider-template';
import { decideProviderFailover, decideModelFallbackFailover } from '@/lib/ai/points/subscription-fallback';
import { scrubMessage } from '@/lib/sentry/scrub';
import { identifyBlockedContent } from './blocked-content';

import type { Logger } from '../../obs/logger';
import { decideForSeam, markFailedEconomyModel } from './point-binding';
import type { BindingDecision } from '@/lib/ai/points/resolver';
import {
  resolveOrgLlmConfig,
  hasFallbackKey,
  type LlmEdgeConfig,
  type OrganizationBudget,
  type OrgLlmConfig,
  type LlmKeySource,
} from './credentials';
import {
  NOTICE_BODY,
  NOTICE_TITLE,
  BLOCK_TITLE,
  PLAN_CAP_BODY,
  blockBody,
  decideBudget,
  decidePlanCap,
  readPlanCap,
  PLAN_CAP_REASON,
  PLAN_CAP_TITLE,
  normalizeBudgetMode,
  DEFAULT_THRESHOLD_PCT,
  BUDGET_SQL,
  type BudgetKey,
} from './budget';
import { bodyAsObject, costReportedByOpenRouter, terraCostByStep, costCents, oneHourCacheWriteTokens } from './pricing';
import { modelCostOutsideEngine } from './catalog-pricing';
import { installationBudgetKey } from '../../../installation/behavior';
import { isBillingEnabledWithMemo } from '../../../installation/modules';
import { createDefaultRegistry, isOfficialOpenRouter, type ProviderRegistry } from './providers';
import { buildStablePrefix } from './stable-prefix';
import { callByCatalogName } from './call-through-catalog-name';
import { measureComposition } from './composicao';
import {
  customEndpointPhase,
  readableDeadline,
  REJECT_FROM,
} from './custom-address-deadline';



export { tool } from 'ai';
export type { ModelMessage, ToolSet } from 'ai';
export type { LlmEdgeConfig } from './credentials';
export { llmEdgeConfigFromEnv, LlmNotConfiguredError } from './credentials';


export class LlmBudgetExceededError extends Error {
  override readonly name = 'llm_budget_exceeded';

  readonly terminal = true;

  constructor(
    reason = 'the organization\'s monthly AI budget was reached — call refused before a single byte went to the provider; adjust the cap in AI Usage › Budget, turn off the protection, or wait for the month to turn (agent_inbox_items kind=budget_exceeded)',
  ) {
    super(reason);
  }
}


export class LlmProviderUnknownError extends Error {
  override readonly name = 'llm_provider_unknown';
  constructor(provider: string) {
    super(`unknown LLM provider in the org's config: ${provider}`);
  }
}


export class LlmModelNotEnabledError extends Error {
  override readonly name = 'llm_model_not_enabled';
  constructor(model: string) {
    super(`model not enabled for the org (enabled_models): ${model}`);
  }
}


export class LlmEndpointRequiresCompanyKeyError extends Error {
  override readonly name = 'llm_endereco_exige_chave_da_empresa';
  constructor() {
    super(
      'the AI address set for this company is only used with its own key, and it has no key saved for this provider — the installation\'s key isn\'t sent to an address chosen by the company; add the company\'s key in AI Agent › Providers, or remove the custom address to go back to the installation\'s default provider',
    );
  }
}


export const ENDPOINT_WITHOUT_COMPANY_KEY_TITLE =
  'The AI refused to use this company\'s custom address without its key';


export const ENDPOINT_WITHOUT_KEY_DEADLINE_TITLE =
  `The AI will stop using this company's custom address without its key on ${readableDeadline()}`;

/** O corpo do aviso — só o HOST do endereço, nunca a URL inteira. */
export function endpointWithoutKeyNoticeBody(d: {
  purpose: string;
  provider: string;
  baseUrl: string;

  degrau: 'avisa' | 'recusa';
}): string {
  const point = POINT_BY_ID.get(d.purpose)?.rotulo ?? d.purpose;
  // Só o host: uma URL pode carregar usuário e senha (`https://u:s@host`) ou um
  // token na query, e este corpo é lido por qualquer pessoa da equipe.
  let destination = 'a custom address';
  try {
    destination = `a custom address (${new URL(d.baseUrl).host})`;
  } catch {
    // Endereço que nem é URL: o aviso segue sem o host, que é detalhe.
  }
  return (
    `The "${point}" point is set in AI Agent › Providers to ${destination}, but this company doesn't have a saved and validated ${d.provider} key. The installation's AI key — the one that pays the bill for all companies on this server — isn't sent to an address chosen by a company. ${(d.degrau === 'recusa'
      ? "The call was refused before going out. Until this is fixed, calls from that point keep being refused; when the point is part of the conversation, the agent stops replying to this company's customers. "
      : `The call WENT THROUGH this time, but that has a deadline: from ${readableDeadline()} on it will be refused, and when the point is part of the conversation the agent stops replying to this company's customers. Fix it before that date. `)}To fix it: add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider.`
  );
}

// Whitelist de params da org (jsonb livre no DB → só o que o seam entende passa).
const paramsSchema = z
  .object({
    temperature: z.number().optional(),
    topP: z.number().optional(),
    topK: z.number().int().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
  })
  .passthrough();


export const DEFAULT_OUTPUT_CAP = 4096;

export function outputCap(fromOrganization: number | undefined, fromCall: number | undefined): number {
  const base = fromOrganization ?? DEFAULT_OUTPUT_CAP;
  return fromCall === undefined ? base : Math.min(base, fromCall);
}


export function organizationOutputCap(params: Record<string, unknown>): number | undefined {
  const readValue = paramsSchema.shape.maxOutputTokens.safeParse(params.maxOutputTokens);
  return readValue.success ? readValue.data : undefined;
}


const PROVIDERS_WITH_MEASURED_NO_REASONING: ReadonlySet<string> = new Set(['anthropic', 'openai']);

export interface RunModelCallInput {
  tenantId: string;
  leadId?: string | null;
  jobId?: string | null;
  variantId?: string | null;

  agentId?: string | null;

  previewRunId?: string | null;

  purpose?: string;
  system?: string;
  messages: ModelMessage[];
  tools?: ToolSet;

  model?: string;

  maxSteps?: number;

  pararQuando?: StopCondition<ToolSet>;

  maxOutputTokens?: number;

  reasoning?: 'none';

  abortSignal?: AbortSignal;

  llmOverride?: import('./credentials').LlmResolveOverride;

  reservaDeFormato?: true;
}


function formatFallbackDecision(
  input: RunModelCallInput,
  purpose: string,
  defaultValue: { provider: string },
): BindingDecision {
  if (purpose !== 'checkpoint' || input.llmOverride === undefined || input.model === undefined) {
    throw new Error('reservaDeFormato only exists for the turn closing, with the model and the agent\'s override');
  }
  return {
    provider: input.llmOverride.provider ?? defaultValue.provider,
    modelId: input.model,
    credentialId: input.llmOverride.credentialId ?? null,
    baseUrl: null,
    origem: 'reserva_de_formato',
    avisos: [],
  };
}

export interface RunModelCallDeps {
  registry?: ProviderRegistry;
  log?: Logger;

  agora?: Date;

  dormir?: (ms: number) => Promise<void>;
}


export type SeamModelResult = Pick<
  Awaited<ReturnType<typeof generateText>>,
  'text' | 'usage' | 'response' | 'responseMessages' | 'steps' | 'toolCalls' | 'finishReason'
>;


export function rawStepUsages(result: { usage: { raw?: unknown }; steps?: ReadonlyArray<{ usage?: { raw?: unknown } }> }): unknown[] {
  const fromSteps = (result.steps ?? []).map((s) => s.usage?.raw).filter((r) => r !== undefined);
  return fromSteps.length > 0 ? fromSteps : [result.usage.raw];
}




export type CallTrace = Pick<
  RunModelCallInput,
  'tenantId' | 'leadId' | 'jobId' | 'variantId' | 'agentId' | 'previewRunId'
>;


interface BudgetRow {
  teto: number | string | null;
  modo: string | null;
  efetivo_em: Date | null;
  limiar_pct: number | string | null;

  gasto: string | number | null;
  avisado_antes: boolean | null;
}



export interface GateInput {
  db: pg.Pool;
  organizationId: string;

  orcamentoDaConfig: OrganizationBudget;
  orcamentoIndisponivelPorque: string | null;
  chave: BudgetKey;

  origemDaChave: LlmKeySource;
  purpose: string;
  provider: string;
  model: string;
  origem: string;
  input: CallTrace;
  log?: Logger;
}


export async function applyBudget(d: GateInput): Promise<void> {
  const common = { organization_id: d.organizationId, purpose: d.purpose };
  const start = Date.now();



  if (d.chave === 'off') {
    return;
  }



  if (d.origemDaChave === 'chave_da_instalacao' && (await isBillingEnabledWithMemo(d.db))) {
    const plan = await readPlanCap(d.db, d.organizationId);
    if ('indisponivel' in plan) {
      d.log?.warn('llm: teto do plano não pôde ser lido — a chamada SEGUE sem ele', {
        ...common,
        causa: plan.indisponivel,
      });
    } else if (
      decidePlanCap({
        tetoUsdCents: plan.tetoUsdCents,
        gastoUsdCents: plan.gastoUsdCents,
        origemDaChave: d.origemDaChave,
        purpose: d.purpose,
        chave: d.chave,
      }).acao === 'bloquear'
    ) {
      await rejectForCap(d, {
        refKind: 'plano',
        titulo: PLAN_CAP_TITLE,
        corpo: PLAN_CAP_BODY,
        erro: new LlmBudgetExceededError(PLAN_CAP_REASON),
        gastoCents: plan.gastoUsdCents,
        tetoCents: plan.tetoUsdCents ?? 0,
        inicio: start,
      });
    }
  }


  if (d.orcamentoIndisponivelPorque !== null) {
    d.log?.warn('llm: orçamento não pôde ser lido — a chamada SEGUE sem teto', {
      ...common,
      causa: d.orcamentoIndisponivelPorque,
    });
    return;
  }
  if (d.orcamentoDaConfig.modo === 'off') {
    return;
  }

  let row: BudgetRow | undefined;
  try {
    const { rows } = await d.db.query<BudgetRow>(BUDGET_SQL, [
      d.organizationId,
      NOTICE_TITLE,
      NOTICE_BODY,
    ]);
    row = rows[0];
  } catch (err) {
    d.log?.warn('llm: consulta de orçamento falhou — a chamada SEGUE sem teto', {
      ...common,
      ...normalizeError(err),
    });
    return;
  }
  if (row === undefined) {


    d.log?.warn('llm: consulta de orçamento não devolveu linha — a chamada SEGUE', common);
    return;
  }

  const spentCents = Number(row.gasto ?? 0);
  const capCents = Number(row.teto ?? 0);
  const verdict = decideBudget({
    modo: normalizeBudgetMode(row.modo),
    tetoCents: capCents,
    gastoCents: spentCents,
    efetivoEm: row.efetivo_em ?? null,
    agora: new Date(),
    purpose: d.purpose,
    chave: d.chave,
    limiarPct: Number(row.limiar_pct ?? DEFAULT_THRESHOLD_PCT),
    avisadoNesteMes: row.avisado_antes === true,
  });

  if (verdict.acao === 'seguir') {
    return;
  }
  if (verdict.acao === 'avisar_e_seguir') {


    d.log?.warn('llm: gasto de IA passou do aviso — a chamada SEGUE', {
      ...common,
      porque: verdict.porque,
      gasto_cents: spentCents,
      teto_cents: capCents,
    });
    return;
  }

  await rejectForCap(d, {
    refKind: 'ai_budget',
    titulo: BLOCK_TITLE,
    corpo: blockBody(spentCents, capCents),
    erro: new LlmBudgetExceededError(),
    gastoCents: spentCents,
    tetoCents: capCents,
    inicio: start,
  });
}


const SELECTION_ORIGIN_DB: Record<string, string> = {
  agente_publicado: 'published_agent',
  economico_coberto_pela_reserva: 'economy_model_covered_by_fallback',
  economico_do_provedor: 'provider_economy_model',
  elevenlabs_escolhido: 'selected_elevenlabs',
  fixo_do_produto: 'product_fixed',
  herdado_de_quem_chamou: 'inherited_from_caller',
  jev_cobriu: 'jev_covered',
  jev_observacao: 'jev_observation',
  jev_teste: 'jev_test',
  padrao_da_organizacao: 'organization_default',
  padrao_openai_compativel: 'openai_compatible_default',
  padrao_openrouter: 'openrouter_default',
  reserva_de_formato: 'format_fallback',
  reserva_do_jev: 'jev_fallback',
  reserva_do_modelo: 'model_fallback',
  servico_da_instalacao: 'installation_service',
  variavel_de_ambiente: 'environment_variable',
};

function dbSelectionOrigin(origin: string): string {
  return SELECTION_ORIGIN_DB[origin] ?? origin;
}

async function rejectForCap(
  d: GateInput,
  r: {
    refKind: 'ai_budget' | 'plano';
    titulo: string;
    corpo: string;
    erro: LlmBudgetExceededError;
    gastoCents: number;
    tetoCents: number;
    inicio: number;
  },
): Promise<never> {
  const dbRefKind = r.refKind === 'plano' ? 'plan' : r.refKind;
  await d.db.query(
    `insert into agent_inbox_items (organization_id, kind, severity, title, body, ref_kind, ref_id)
     select $1, 'budget_exceeded', 'critical', $2, $3, '${dbRefKind}', $1
     where not exists (
       select 1 from agent_inbox_items
       where organization_id = $1 and kind = 'budget_exceeded' and status = 'open'
         and ref_kind = '${dbRefKind}'
     )
     -- on conflict SEM ALVO pela mesma razão do statement do orçamento
     -- (SQL_ORCAMENTO): a forma com alvo exige que o índice já exista, e um
     -- clone fora de ordem falharia aqui com 42P10 — trocando a RECUSA (o erro
     -- lançado abaixo) por um erro de banco. Sem alvo, se outro processo abriu o
     -- mesmo item entre a guarda e o insert, a linha não entra e a recusa
     -- continua valendo. Cada família tem o seu índice (0540 para o orçamento
     -- da org; o da cobrança para o plano), então um não cala o outro.
     on conflict do nothing`,
    [d.organizationId, r.titulo, r.corpo],
  );


  await recordFailure(d.db, {
    input: d.input,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    origem: d.origem,
    latencyMs: Date.now() - r.inicio,
    erro: r.erro,
  }).catch(() => {
    // Gravar a recusa não pode impedir a recusa.
  });
  d.log?.warn(
    r.refKind === 'plano' ? 'llm: chamada recusada pelo teto de IA do plano' : 'llm: chamada recusada por orçamento',
    {
      organization_id: d.organizationId,
      purpose: d.purpose,
      provider: d.provider,
      model: d.model,
      gasto_cents: r.gastoCents,
      teto_cents: r.tetoCents,
    },
  );
  throw r.erro;
}


async function recordKeylessAddressRefusal(d: {
  db: pg.Pool;
  input: RunModelCallInput;
  purpose: string;
  provider: string;
  model: string;
  origem: string;
  baseUrl: string;

  degrau: 'avisa' | 'recusa';
  log?: Logger;
}): Promise<LlmEndpointRequiresCompanyKeyError | null> {
  const error = new LlmEndpointRequiresCompanyKeyError();
  const common = {
    organization_id: d.input.tenantId,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
  };

  try {
    await d.db.query(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body)
       select $1, 'other', 'critical', $2, $3
       where not exists (
         select 1 from agent_inbox_items
         where organization_id = $1 and kind = 'other' and title = $2 and status = 'open'
       )`,
      [
        d.input.tenantId,
        d.degrau === 'recusa' ? ENDPOINT_WITHOUT_COMPANY_KEY_TITLE : ENDPOINT_WITHOUT_KEY_DEADLINE_TITLE,
        endpointWithoutKeyNoticeBody({
          purpose: d.purpose,
          provider: d.provider,
          baseUrl: d.baseUrl,
          degrau: d.degrau,
        }),
      ],
    );
  } catch (err) {
    d.log?.warn('llm: o aviso da recusa por endereço sem chave da empresa não abriu — a recusa segue', {
      ...common,
      ...normalizeError(err),
    });
  }

  if (d.degrau === 'avisa') {


    d.log?.warn(
      'llm: endereço da empresa com a chave da instalação — a chamada SEGUE até o prazo',
      { ...common, recusa_a_partir_de: REJECT_FROM },
    );
    return null;
  }

  await recordFailure(d.db, {
    input: d.input,
    purpose: d.purpose,
    provider: d.provider,
    model: d.model,
    origem: d.origem,
    latencyMs: 0,
    erro: error,
  }).catch(() => {
    // Gravar a recusa não pode impedir a recusa.
  });

  d.log?.warn('llm: chamada recusada — endereço escolhido pela empresa com a chave da instalação', common);
  return error;
}


export function tailCache(
  provider: string,
  maxSteps: number | undefined,
): { providerOptions?: { anthropic: { cacheControl: { type: 'ephemeral'; ttl: '5m' } } } } {
  if (provider !== 'anthropic' || !hasToolLoop(maxSteps)) return {};
  return { providerOptions: { anthropic: { cacheControl: { type: 'ephemeral', ttl: '5m' } } } };
}


export function hasToolLoop(maxSteps: number | undefined): boolean {
  return maxSteps !== undefined && maxSteps > 1;
}


export function openRouterBodyInResult(
  provider: string,
  baseUrl: string | undefined,
): { include?: { responseBody: true } } {
  return provider === 'openrouter' && isOfficialOpenRouter(baseUrl) ? { include: { responseBody: true } } : {};
}

export async function runModelCall(db: pg.Pool, cfg: LlmEdgeConfig, input: RunModelCallInput, deps: RunModelCallDeps = {}) {


  const registry = deps.registry ?? createDefaultRegistry({ deepseekThinking: cfg.deepseekThinking });
  const purpose = input.purpose ?? 'agent_turn';



  const defaultValue = await resolveOrgLlmConfig(db, cfg, input.tenantId, input.llmOverride);



  const decision = input.reservaDeFormato ? formatFallbackDecision(input, purpose, defaultValue) : await decideForSeam(db, {
    organizationId: input.tenantId,
    purpose,
    modeloDoCallSite: input.model,
    overrideDoAgente:
      input.llmOverride === undefined
        ? null
        : {
            provider: input.llmOverride.provider ?? defaultValue.provider,
            credentialId: input.llmOverride.credentialId ?? null,
            model: input.model,
          },
    padraoDaOrganizacao: { provider: defaultValue.provider, defaultModel: defaultValue.defaultModel },
    modelosHabilitados: defaultValue.enabledModels,
  }, deps.log ? { log: deps.log } : {});



  const alreadyLoadedCredential = input.llmOverride?.credentialId ?? null;
  const needsAnotherCredential =
    decision.provider !== defaultValue.provider ||
    (decision.credentialId !== null && decision.credentialId !== alreadyLoadedCredential);

  let config = needsAnotherCredential
    ? await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: decision.provider,
        credentialId: decision.credentialId,
      })
    : defaultValue;

  const decidedModel = decision.modelId;
  if (decidedModel === null || decidedModel === undefined) {
    throw new Error(
      "LLM model not set — set the point in the providers panel, organizations.settings.llm.default_model, or pass input.model",
    );
  }


  let model: string = decidedModel;
  let origin = decision.origem;

  const pair = validateProviderModelPair(config.provider, model);
  if (!pair.valido) {
    deps.log?.error('llm: provider+model pair refused before a single byte went out', {
      organization_id: input.tenantId,
      purpose,
      provider: config.provider,
      model,
      origem_da_escolha: decision.origem,
      motivo: pair.motivo,
    });
    throw new InvalidProviderModelPairError(config.provider, model, pair.motivo, purpose);
  }
  if (config.enabledModels.length > 0 && !config.enabledModels.includes(model)) {
    throw new LlmModelNotEnabledError(model);
  }
  const factory = registry[config.provider];
  if (factory === undefined) {
    throw new LlmProviderUnknownError(config.provider);
  }
  const parsedParams = paramsSchema.safeParse(config.params);
  if (!parsedParams.success) {
    throw new Error('invalid params in organizations.settings.llm.params — fix the org\'s config');
  }
  const { temperature, topP, topK, maxOutputTokens } = parsedParams.data;


  if (decision.baseUrl && config.origemDaChave === 'chave_da_instalacao') {
    const errorOrNull = await recordKeylessAddressRefusal({
      db,
      input,
      purpose,
      provider: config.provider,
      model,
      origem: decision.origem,
      baseUrl: decision.baseUrl,
      degrau: customEndpointPhase(deps.agora ?? new Date()),
      ...(deps.log ? { log: deps.log } : {}),
    });
    if (errorOrNull) throw errorOrNull;
  }


  const budgetGate = async (cfgUsada: OrgLlmConfig): Promise<void> =>
    applyBudget({
      db,
      organizationId: input.tenantId,
      orcamentoDaConfig: cfgUsada.orcamento,
      orcamentoIndisponivelPorque: cfgUsada.orcamentoIndisponivelPorque,


      chave: installationBudgetKey(cfg.budgetEnforcement ?? 'on'),

      origemDaChave: cfgUsada.origemDaChave,
      purpose,
      provider: cfgUsada.provider,
      model,
      origem: decision.origem,
      input,
      ...(deps.log ? { log: deps.log } : {}),
    });
  await budgetGate(config);



  const prefix = buildStablePrefix({
    system: input.system,
    tools: input.tools,
    cacheTtl: cfg.cacheTtl ?? '1h',
    esquemaSemPadrao: cfg.esquemaSemPadrao,
  });

  let startedAt = Date.now();
  let result: Awaited<ReturnType<typeof generateText>>;



  let baseUrlDaChamadaEfetiva: string | undefined;
  const callWith = async (
    cfgUsada: OrgLlmConfig,
    fabrica: (typeof factory),
    options: { soOEnderecoDaCredencial?: boolean } = {},
  ) => {


    const baseUrlDaChamada = options.soOEnderecoDaCredencial
      ? (cfgUsada.baseUrl ?? undefined)
      : (decision.baseUrl ?? cfgUsada.baseUrl ?? undefined);
    baseUrlDaChamadaEfetiva = baseUrlDaChamada;
    const opcoesBase = {

      model: fabrica(cfgUsada.apiKey, model, baseUrlDaChamada, {
        ttl: cfg.cacheTtl ?? '1h',
        cauda: hasToolLoop(input.maxSteps),
        sessao: createHash('sha256')
          .update([input.tenantId, input.agentId ?? '', purpose, model].join('|'))
          .digest('hex')
          .slice(0, 32),
      }),
      system: prefix.system,
      messages: input.messages,
      abortSignal: input.abortSignal,
      tools: guardServiceTools(prefix.tools),

      repairToolCall: callByCatalogName,
      stopWhen:
        input.maxSteps === undefined
          ? undefined
          : input.pararQuando === undefined
            ? stepCountIs(input.maxSteps)
            : [stepCountIs(input.maxSteps), input.pararQuando],
      ...tailCache(cfgUsada.provider, input.maxSteps),
    };

    if (cfgUsada.provider === SUBSCRIPTION_PROVIDER) {


      let originalStreamError: unknown = null;
      const streamed = streamText({
        ...opcoesBase,
        providerOptions: { openai: { store: false } },
        onError: ({ error }) => {
          originalStreamError = error;
        },
      });
      let text: string;
      let usage: Awaited<typeof streamed.usage>;
      let response: Awaited<typeof streamed.response>;
      let steps: Awaited<typeof streamed.steps>;
      let responseMessages: Awaited<typeof streamed.responseMessages>;
      let toolCalls: Awaited<typeof streamed.toolCalls>;
      // `finishReason` ('stop' | 'length' | 'tool-calls' | ...).
      let finishReason: Awaited<typeof streamed.finishReason>;
      try {
        [text, usage, response, steps, responseMessages, toolCalls, finishReason] = await Promise.all([
          streamed.text,
          streamed.usage,
          streamed.response,
          streamed.steps,
          streamed.responseMessages,

          streamed.toolCalls,
          streamed.finishReason,
        ]);
      } catch (sdkError) {
        throw originalStreamError ?? sdkError;
      }


      const streamResult = {
        text,
        usage,
        response: { ...response, messages: responseMessages },
        responseMessages,
        steps,
        toolCalls,
        finishReason,
      } satisfies SeamModelResult;
      return streamResult as unknown as Awaited<ReturnType<typeof generateText>>;
    }

    return generateText({
      ...opcoesBase,
      temperature,
      topP,
      topK,
      maxOutputTokens: outputCap(maxOutputTokens, input.maxOutputTokens),

      ...openRouterBodyInResult(cfgUsada.provider, baseUrlDaChamada),


      ...(input.reasoning !== undefined && PROVIDERS_WITH_MEASURED_NO_REASONING.has(cfgUsada.provider)
        ? { reasoning: input.reasoning }
        : {}),
    });
  };




  const turnRefresh: { recusa: string | null } = { recusa: null };



  const IN_PROGRESS_WAIT_STEP_MS = 1_000;
  const IN_PROGRESS_WAIT_POLLS = 20;
  const sleep = deps.dormir ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const rereadAndConfigureRefresh = async (
    cfgUsada: OrgLlmConfig,
    situation: 'renovacao_bem_sucedida' | 'em_curso',
    reread: { cfg: OrgLlmConfig | null },
  ): Promise<unknown> => {


    const maxPolls = situation === 'em_curso' ? IN_PROGRESS_WAIT_POLLS : 1;
    for (let poll = 0; poll < maxPolls; poll += 1) {
      if (poll > 0) await sleep(IN_PROGRESS_WAIT_STEP_MS);
      let access_token: string | null = null;
      try {
        const tokens = await readCodexLogin({ admin: createAdminClient(), orgId: input.tenantId });
        access_token = tokens?.access_token ?? null;
      } catch {


        access_token = null;
      }
      if (access_token !== null && access_token !== cfgUsada.apiKey) {
        reread.cfg = { ...cfgUsada, apiKey: access_token };
        return { repetir: true };
      }
    }
    return {
      repetir: false as const,
      motivo: situation === 'em_curso' ? 'em_curso_sem_token_novo' : 'releitura_sem_token_novo',
    };
  };


  type SubscriptionAttempt =
    | { ok: true; resultado: Awaited<ReturnType<typeof generateText>> }
    | { ok: false; erro: unknown };
  const callWithRefreshOn401 = async (
    cfgUsada: OrgLlmConfig,
    fabrica: typeof factory,
  ): Promise<Awaited<ReturnType<typeof generateText>>> => {
    const reread: { cfg: OrgLlmConfig | null } = { cfg: null };
    const { corpo: body, tentativas: attempts, motivoDaRenovacao: refreshReason } = await callWithSingleRetryOn401<SubscriptionAttempt>({
      tentar: async () => {


        const currentCfg = reread.cfg ?? cfgUsada;
        try {
          return {
            status: 200,
            corpo: { ok: true as const, resultado: await callWith(currentCfg, fabrica) },
          };
        } catch (error) {

          return { status: normalizeError(error).http_status ?? 0, corpo: { ok: false as const, erro: error } };
        }
      },
      renovarApos401: async () => {
        const r = await renewSubscriptionOnTurn({
          admin: createAdminClient(),
          orgId: input.tenantId,
        });
        if (r.ok) {
          deps.log?.warn('llm: a assinatura respondeu 401 — login renovado no meio do turno', {
            organization_id: input.tenantId,
            purpose,
            provider: cfgUsada.provider,
            model,
          });


          return await rereadAndConfigureRefresh(cfgUsada, 'renovacao_bem_sucedida', reread);
        }
        const reason = r.motivoDetalhe ? `${r.motivo}:${r.motivoDetalhe}` : r.motivo;


        if (r.motivo === 'falha' || r.motivo === 'nao_encontrada') {
          turnRefresh.recusa = reason;
        }
        deps.log?.error('llm: the subscription responded 401 and the renewal was REFUSED', {
          organization_id: input.tenantId,
          purpose,
          provider: cfgUsada.provider,
          model,
          motivo: reason,
        });
        if (r.motivo === 'em_curso') {


          return await rereadAndConfigureRefresh(cfgUsada, 'em_curso', reread);
        }


        return { repetir: false as const, motivo: 'renovacao_recusada' };
      },
    });


    if (refreshReason !== undefined) {
      deps.log?.warn('llm: 401 sem repetição — a renovação não entregou token novo', {
        organization_id: input.tenantId,
        purpose,
        provider: cfgUsada.provider,
        model,
        motivo: refreshReason,
      });
    }
    if (body.ok) {
      if (attempts > 1) {
        deps.log?.warn('llm: a chamada seguiu depois de renovar o login da assinatura', {
          organization_id: input.tenantId,
          purpose,
          tentativas: attempts,
        });
      }
      return body.resultado;
    }
    throw body.erro;
  };


  const failureFallback = async (failure: unknown): Promise<OrgLlmConfig | null> => {


    if (config.provider !== SUBSCRIPTION_PROVIDER) return null;

    if (input.abortSignal?.aborted) return null;
    // `error_message` já vem redigida (chaves/Bearer fora) — e é só ela que a
    // classificação usa, para separar "token expirado" de "sem autorização".
    const { http_status: status, error_message: detail } = normalizeError(failure);
    const hasFallback = await hasFallbackKey(db, cfg, input.tenantId);
    const failureDecision = decideProviderFailover({
      provider: config.provider,
      status,
      detalhe: detail,
      temChaveDeReserva: hasFallback,
    });
    if (failureDecision === null || failureDecision.acao !== 'tentar_reserva') return null;
    try {
      return await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: failureDecision.provedorDeReserva,
        credentialId: null,
      });
    } catch {


      return null;
    }
  };


  const callModelFallback = async (
    failure: unknown,
  ): Promise<Awaited<ReturnType<typeof generateText>>> => {

    if (input.abortSignal?.aborted) throw failure;
    const { http_status: status, error_message: detail } = normalizeError(failure);
    const fallbackDecision = decideModelFallbackFailover({
      reserva: input.llmOverride?.reservaDeModelo ?? null,
      status,
      detalhe: detail,


      jaCaiuParaAReserva: false,
    });
    if (fallbackDecision === null) throw failure;
    const modelFallbackFactory = registry[fallbackDecision.provedorDeReserva];


    if (modelFallbackFactory === undefined) throw failure;
    const fallbackPair = validateProviderModelPair(
      fallbackDecision.provedorDeReserva,
      fallbackDecision.modeloDeReserva,
    );
    if (!fallbackPair.valido) throw failure;
    let fallbackConfig: OrgLlmConfig;
    try {
      fallbackConfig = await resolveOrgLlmConfig(db, cfg, input.tenantId, {
        provider: fallbackDecision.provedorDeReserva,
        credentialId: null,
      });
    } catch {


      throw failure;
    }


    if (
      fallbackConfig.enabledModels.length > 0 &&
      !fallbackConfig.enabledModels.includes(fallbackDecision.modeloDeReserva)
    ) {
      throw failure;
    }


    config = fallbackConfig;
    model = fallbackDecision.modeloDeReserva;
    origin = 'reserva_do_modelo';
    await budgetGate(fallbackConfig);
    deps.log?.warn('llm: modelo principal indisponível — chamada caiu na reserva de modelo', {
      organization_id: input.tenantId,
      purpose,
      provider: fallbackConfig.provider,
      modelo_principal: decidedModel,
      modelo_de_reserva: fallbackDecision.modeloDeReserva,
      motivo: fallbackDecision.motivo,
      origem_da_escolha: origin,
    });
    startedAt = Date.now();
    return callWith(fallbackConfig, modelFallbackFactory, { soOEnderecoDaCredencial: true });
  };


  let subscriptionError: ReturnType<typeof normalizeError> | null = null;


  const failedSubscriptionFields = (): Record<string, unknown> => {
    const error = subscriptionError;
    if (error === null) return {};
    return {
      http_status_da_assinatura: error.http_status,
      codigo_da_assinatura: error.error_code,
      erro_da_assinatura: error.error_message,
    };
  };

  try {
    input.abortSignal?.throwIfAborted();


    try {
      result =
        config.provider === SUBSCRIPTION_PROVIDER
          ? await callWithRefreshOn401(config, factory)
          : await callWith(config, factory);
    } catch (primaryFailure) {
      const fallback = await failureFallback(primaryFailure);
      const fallbackFactory = fallback === null ? undefined : registry[fallback.provider];


      if (fallback !== null && fallbackFactory !== undefined) {


        config = fallback;
        await budgetGate(fallback);


        subscriptionError = normalizeError(primaryFailure);
        deps.log?.warn('llm: assinatura indisponível — chamada caiu na reserva', {
          organization_id: input.tenantId,
          purpose,
          provider: fallback.provider,
          model,
          origem_da_escolha: decision.origem,
          // Os dois lados do aviso: QUEM caiu, com status e mensagem (redigida),
          // e QUEM assumiu.
          ...failedSubscriptionFields(),
        });
        result = await callWith(fallback, fallbackFactory);
      } else {


        result = await callModelFallback(primaryFailure);
      }
    }
  } catch (err) {
    err = identifyBlockedContent(err) ?? err;


    const modelFallback = decision.reserva;
    const { error_code: failureCode, http_status: failureStatus } = normalizeError(err);
    const currentFactory = registry[config.provider];
    const usesModelFallback =
      modelFallback !== undefined &&
      currentFactory !== undefined &&
      (failureCode === 'modelo_inexistente' || failureStatus === 403) &&
      !(err instanceof LlmBudgetExceededError) &&
      input.abortSignal?.aborted !== true &&
      (config.enabledModels.length === 0 || config.enabledModels.includes(modelFallback.modelId));
    const failureOrigin = usesModelFallback ? 'economico_coberto_pela_reserva' : origin;
    await recordFailure(db, {
      input,
      purpose,
      provider: config.provider,
      model,
      origem: failureOrigin,
      latencyMs: Date.now() - startedAt,
      erro: err,


      erroDaAssinatura: subscriptionError,
    }).catch(() => {
      // O log da falha não pode causar uma segunda falha.
    });


    if (
      config.provider === SUBSCRIPTION_PROVIDER &&
      failureStatus === 401 &&
      turnRefresh.recusa !== null
    ) {
      await syncSubscriptionNotice(createAdminClient(), {
        organizationId: input.tenantId,
        conectada: false,
        recusa: turnRefresh.recusa,
      }).catch(() => 'falhou');
    }
    const failureFields = {
      organization_id: input.tenantId,
      purpose,
      provider: config.provider,
      model,
      origem_da_escolha: failureOrigin,
      ...normalizeError(err),


      ...failedSubscriptionFields(),
    };
    if (!usesModelFallback || modelFallback === undefined || currentFactory === undefined) {
      deps.log?.error('llm: call failed', failureFields);
      throw err;
    }
    deps.log?.warn('llm: chamada falhou', failureFields);


    markFailedEconomyModel(input.tenantId, config.provider, model, Date.now());
    deps.log?.warn('llm: o modelo econômico falhou — repetindo no modelo de antes', {
      organization_id: input.tenantId,
      purpose,
      modelo_economico: model,
      modelo_de_reserva: modelFallback.modelId,
    });
    model = modelFallback.modelId;
    origin = modelFallback.origem;
    startedAt = Date.now();
    try {
      result = await callWith(config, currentFactory);
    } catch (fallbackErr) {
      fallbackErr = identifyBlockedContent(fallbackErr) ?? fallbackErr;
      await recordFailure(db, {
        input,
        purpose,
        provider: config.provider,
        model,
        origem: origin,
        latencyMs: Date.now() - startedAt,
        erro: fallbackErr,
      }).catch(() => {});
      deps.log?.error('llm: call failed', {
        organization_id: input.tenantId,
        purpose,
        provider: config.provider,
        model,
        origem_da_escolha: origin,
        ...normalizeError(fallbackErr),
      });
      throw fallbackErr;
    }
  }
  const latencyMs = Date.now() - startedAt;

  const cacheWriteTokens = result.usage.inputTokenDetails.cacheWriteTokens ?? 0;
  const cacheWrite1hTokens = oneHourCacheWriteTokens(rawStepUsages(result), cacheWriteTokens);
  const usage = {
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
    cacheReadTokens: result.usage.inputTokenDetails.cacheReadTokens ?? 0,
    cacheWriteTokens,
    ...(cacheWrite1hTokens !== undefined ? { cacheWrite1hTokens } : {}),
  };


  const reported =
    config.provider === 'openrouter' && isOfficialOpenRouter(baseUrlDaChamadaEfetiva)
      ? costReportedByOpenRouter(result)
      : undefined;
  let cost = reported ?? terraCostByStep(model, result) ?? costCents(model, usage, cfg.cacheTtl ?? '1h');
  let costOrigin: 'catalogo_da_instalacao' | 'informado_pelo_provedor' | undefined =
    reported !== undefined ? 'informado_pelo_provedor' : undefined;
  if (cost === null) {
    cost = await modelCostOutsideEngine(db, {
      model,
      provider: config.provider,
      usage,
      log: deps.log,
    });
    if (cost !== null) costOrigin = 'catalogo_da_instalacao';
  }

  const upstreamProvider = (bodyAsObject(result.response?.body) as { provider?: unknown } | undefined)?.provider;


  const composition = await measureComposition({
    system: input.system,
    tools: input.tools,
    esquemaSemPadrao: cfg.esquemaSemPadrao,
    messages: input.messages,
  }).catch((e: unknown) => {
    deps.log?.warn('llm: composição do pedido não medida', {
      organization_id: input.tenantId,
      purpose,
      erro: String(e).slice(0, 120),
    });
    return null;
  });

  const steps = result.steps?.length || null;
  const firstStepInput = result.steps?.[0]?.usage?.inputTokens ?? null;

  const { rows } = await db.query<{ id: string }>(
    `insert into llm_calls
       (organization_id, contact_id, job_id, variant_id, purpose, provider, model,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_cents, latency_ms,
        status, selection_origin, agent_id,
        steps, first_step_input_tokens, system_chars, tool_chars, message_chars,
        media_parts, prefix_hash, preview_run_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ok', $14, $15,
        $16, $17, $18, $19, $20, $21, $22, $23)
     returning id`,
    [
      input.tenantId,
      input.leadId ?? null,
      input.jobId ?? null,
      input.variantId ?? null,
      purpose,
      config.provider,
      model,
      usage.inputTokens,
      usage.outputTokens,
      usage.cacheReadTokens,
      usage.cacheWriteTokens,
      cost,
      latencyMs,
      dbSelectionOrigin(origin),
      input.agentId ?? null,
      steps,
      firstStepInput,
      composition?.charsSistema ?? null,
      composition?.charsFerramentas ?? null,
      composition?.charsMensagens ?? null,
      composition?.partesDeMidia ?? null,
      composition?.prefixoHash ?? null,

      input.previewRunId ?? null,
    ],
  );

  // Só métricas — nunca conteúdo de mensagem (PII) nem chave.
  deps.log?.info('llm: chamada concluída', {
    organization_id: input.tenantId,
    provider: config.provider,
    model,
    purpose,


    origem_da_escolha: origin,
    ...usage,
    cost_cents: cost,


    ...(costOrigin !== undefined ? { custo_origem: costOrigin } : {}),


    ...(typeof upstreamProvider === 'string' ? { provedor_de_origem: upstreamProvider } : {}),
    latency_ms: latencyMs,
    passos: steps,
    entrada_do_primeiro_passo: firstStepInput,
  });
  for (const warning of decision.avisos) {
    deps.log?.warn('llm: configuração do ponto tem incoerência', {
      organization_id: input.tenantId,
      purpose,
      aviso: warning,
    });
  }

  return {
    result,
    callId: rows[0]?.id ?? null,
    provider: config.provider,
    model,
    usage,
    costCents: cost,
    latencyMs,

    origem: origin,
    avisos: decision.avisos,
  };
}




function errorHttpStatus(err: unknown, depth = 0): number | null {
  if (!err || typeof err !== 'object' || depth > 3) return null;
  const e = err as {
    statusCode?: unknown;
    status?: unknown;
    lastError?: unknown;
    errors?: unknown;
    cause?: unknown;
  };
  if (typeof e.statusCode === 'number') return e.statusCode;
  if (typeof e.status === 'number') return e.status;
  if (e.lastError) return errorHttpStatus(e.lastError, depth + 1);
  if (Array.isArray(e.errors) && e.errors.length > 0) {
    return errorHttpStatus(e.errors[e.errors.length - 1], depth + 1);
  }
  if (e.cause) return errorHttpStatus(e.cause, depth + 1);
  return null;
}

export function normalizeError(err: unknown): {
  error_code: string;
  error_message: string;
  http_status: number | null;
} {
  const blockage = identifyBlockedContent(err);
  if (blockage) return { error_code: 'conteudo_bloqueado', error_message: blockage.message, http_status: blockage.statusCode ?? null };
  const raw = err instanceof Error ? err.message : String(err);
  const status = errorHttpStatus(err);



  if (err instanceof LlmBudgetExceededError) {
    return { error_code: 'orcamento_esgotado', error_message: redactProviderMessage(raw), http_status: null };
  }

  if (err instanceof LlmEndpointRequiresCompanyKeyError) {
    return {
      error_code: 'endereco_exige_chave_da_empresa',
      error_message: redactProviderMessage(raw),
      http_status: null,
    };
  }

  let code = 'erro_desconhecido';
  if (status === 401 || status === 403 || /unauthor|invalid.*api.?key|authentication|incorrect api key/i.test(raw)) {
    code = 'credencial_recusada';
  } else if (status === 404 || /model.*not.*found|does not exist/i.test(raw)) {
    code = 'modelo_inexistente';
  } else if (status === 429 || /rate.?limit|quota|insufficient.*credit|credit balance is too low|no credits remaining/i.test(raw)) {


    code = 'limite_ou_saldo';
  } else if ((status !== null && status >= 500) || /timeout|ECONNREFUSED|fetch failed|network/i.test(raw)) {
    code = 'provedor_indisponivel';
  } else if (/tool|function.?call/i.test(raw)) {
    code = 'modelo_sem_ferramentas';
  }

  return {
    error_code: code,
    // Redigida E truncada. O comentário anterior dizia "sem
    // prompt/resposta/chave" e o único tratamento era o `slice` — a garantia …
    error_message: redactProviderMessage(raw),
    http_status: typeof status === 'number' ? status : null,
  };
}

/**
 * Tira da mensagem do provedor o que não pode aparecer numa tela: segredo e
 * dado do titular.
 */
export function redactProviderMessage(raw: string): string {
  const withoutSecret = raw
    // Chaves de API dos provedores que este produto fala: `sk-ant-…`,
    // `sk-or-v1-…`, `sk-proj-…`, `sk-…`, e as do Google (`AIza…`).
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[CHAVE]')
    .replace(/\bAIza[A-Za-z0-9_-]{10,}/g, '[CHAVE]')
    // A do Jev (`apikey_<hex>_<hex>`), que não tem `sk-` e aparece solta.
    .replace(/\bapikey_[A-Za-z0-9_]{16,}/g, '[CHAVE]')
    // O header inteiro, em qualquer caixa, com ou sem `Authorization:` na
    // frente — é assim que ele costuma aparecer ecoado num corpo de erro.
    .replace(/\b[Bb]earer\s+[A-Za-z0-9._-]{8,}/g, 'Bearer [CHAVE]')
    .replace(/\b(x-api-key|api[-_]?key|authorization)\b\s*[:=]\s*\S+/gi, '$1: [CHAVE]');
  return scrubMessage(withoutSecret).slice(0, 500);
}


function failureLabel(
  side: 'assinatura' | 'reserva',
  error: { error_code: string; error_message: string; http_status: number | null },
): string {
  return `${side}: ${error.error_code} (HTTP ${error.http_status ?? 'no status'}): ${error.error_message}`;
}


async function recordFailure(
  db: pg.Pool,
  d: {
    input: CallTrace;
    purpose: string;
    provider: string;
    model: string;
    origem: string;
    latencyMs: number;
    erro: unknown;

    erroDaAssinatura?: ReturnType<typeof normalizeError> | null;
  },
): Promise<void> {
  const { error_code, error_message, http_status } = normalizeError(d.erro);
  const subscriptionError = d.erroDaAssinatura ?? null;
  const rowMessage =
    subscriptionError === null
      ? error_message
      : `${failureLabel('assinatura', subscriptionError)} | ${failureLabel('reserva', { error_code, error_message, http_status })}`;
  await db.query(
    `insert into llm_calls
       (organization_id, contact_id, job_id, variant_id, purpose, provider, model,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_cents, latency_ms,
        status, error_code, error_message, http_status, selection_origin, agent_id,
        preview_run_id)
     values ($1, $2, $3, $4, $5, $6, $7, 0, 0, 0, 0, null, $8, 'error', $9, $10, $11, $12, $13, $14)`,
    [
      d.input.tenantId,
      d.input.leadId ?? null,
      d.input.jobId ?? null,
      d.input.variantId ?? null,
      d.purpose,
      d.provider,
      d.model,
      d.latencyMs,
      error_code,
      rowMessage,
      http_status,
      dbSelectionOrigin(d.origem),
      d.input.agentId ?? null,

      d.input.previewRunId ?? null,
    ],
  );
}
