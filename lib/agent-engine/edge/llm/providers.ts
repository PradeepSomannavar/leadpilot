
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';

import { PROVEDOR_POR_ASSINATURA } from '@/lib/ai/pontos/provedores';
import { fetchParaDestinoDaOrganizacao } from '@/lib/automation/destinos-internos-autorizados';

import { allowlistedFetch, buildAllowlist } from '../egress';
import { comCacheDaAnthropicNoOpenRouter, type CacheDaChamada } from './cache-da-openrouter';


export type ProviderRegistry = Record<
  string,
  (apiKey: string, modelId: string, baseUrl?: string, cache?: CacheDaChamada) => LanguageModel
>;


const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com';
const OPENAI_ENDPOINT = 'https://api.openai.com';
const GOOGLE_ENDPOINT = 'https://generativelanguage.googleapis.com';

export const OPENROUTER_ENDPOINT = process.env.OPENROUTER_BASE_URL?.trim() || 'https://openrouter.ai/api/v1';


export function ehOpenRouterOficial(baseUrl?: string): boolean {
  try {
    return new URL(baseUrl ?? OPENROUTER_ENDPOINT).hostname === 'openrouter.ai';
  } catch {

    return false;
  }
}


export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com';


export const REQUESTY_ENDPOINT = 'https://router.requesty.ai/v1';


export const OPENAI_CODEX_ENDPOINT = 'https://api.openai.com/v1';


export const OPENAI_MODELS_ENDPOINT = 'https://api.openai.com/v1/models';


export function cabecalhosDeAtribuicaoOpenRouter(): Record<string, string> | undefined {
  const url = process.env.OPENROUTER_APP_URL?.trim();
  const title = process.env.OPENROUTER_APP_TITLE?.trim();
  const headers: Record<string, string> = {};
  if (url) headers['HTTP-Referer'] = url;
  if (title) headers['X-Title'] = title;
  return Object.keys(headers).length > 0 ? headers : undefined;
}


export type RaciocinioDeepseek = 'provider' | 'disabled';


function withReasoningOff(inner: typeof fetch): typeof fetch {
  return (input, init) => {
    const body = init?.body;
    if (typeof body === 'string') {
      try {
        const json = JSON.parse(body) as Record<string, unknown>;
        const rawReasoning = json['reasoning'];
        const reasoning =
          rawReasoning !== null && typeof rawReasoning === 'object'
            ? (rawReasoning as Record<string, unknown>)
            : {};
        return inner(input, {
          ...init,
          body: JSON.stringify({
            ...json,
            thinking: { type: 'disabled' },
            reasoning: { ...reasoning, effort: 'none' },
          }),
        });
      } catch {
        // Corpo não-JSON: repassa intacto. Um ajuste de tuning nunca pode
        // derrubar a chamada que ele veio otimizar.
      }
    }
    return inner(input, init);
  };
}


export type EsforcoDeRaciocinioOpenAI = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
const OPENAI_EFFORTS: readonly EsforcoDeRaciocinioOpenAI[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

export function esforcoDeRaciocinioOpenAI(
  value: string | undefined = process.env.OPENAI_REASONING_EFFORT,
): EsforcoDeRaciocinioOpenAI | null {
  const v = value?.trim().toLowerCase();
  if (!v) return null;
  if (!(OPENAI_EFFORTS as readonly string[]).includes(v)) {
    throw new Error(`invalid OPENAI_REASONING_EFFORT — use ${OPENAI_EFFORTS.join(', ')} (or leave it empty)`);
  }
  return v as EsforcoDeRaciocinioOpenAI;
}


export function modeloOpenAIRaciocina(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return /^(o\d|gpt-5|gpt-6)/.test(id) && !id.includes('chat');
}


function modelAcceptedEffort(
  modelId: string,
  effort: EsforcoDeRaciocinioOpenAI,
): EsforcoDeRaciocinioOpenAI {
  if (effort !== 'none' && effort !== 'minimal') return effort;
  const id = modelId.toLowerCase();
  const major = /^gpt-(\d+)/.exec(id)?.[1];
  if (major === undefined || Number(major) < 6) return effort;
  const acceptsNone = id === 'gpt-6-luna' || id === 'gpt-6-sol' || id === 'gpt-6.1-terra';
  return acceptsNone ? 'none' : 'low';
}


function withReasoningEffort(inner: typeof fetch, effort: EsforcoDeRaciocinioOpenAI): typeof fetch {
  return (input, init) => {
    const body = init?.body;
    if (typeof body === 'string') {
      try {
        const json = JSON.parse(body) as Record<string, unknown>;
        const raw = json['reasoning'];
        const reasoning = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        if (typeof reasoning['effort'] === 'string') return inner(input, init);
        return inner(input, { ...init, body: JSON.stringify({ ...json, reasoning: { ...reasoning, effort: effort } }) });
      } catch {
        // Corpo não-JSON: repassa intacto — um ajuste de tuning nunca derruba a chamada.
      }
    }
    return inner(input, init);
  };
}


export function fetchDoProvedor(endpoint: string, allowedHosts: readonly string[] = []): typeof fetch {
  const allow = buildAllowlist([endpoint, ...allowedHosts]);
  return (input, init) => {
    const url = typeof input === 'string' || input instanceof URL ? input : input.url;
    return allowlistedFetch(url, init, { allowlist: allow });
  };
}


export function createDefaultRegistry(opts?: {
  allowedHosts?: string[];

  deepseekThinking?: RaciocinioDeepseek;

  openaiReasoningEffort?: EsforcoDeRaciocinioOpenAI | null;

  openrouterPromptCache?: boolean;
}): ProviderRegistry {
  const extra = opts?.allowedHosts ?? [];
  const openAIEffort =
    opts?.openaiReasoningEffort !== undefined ? opts.openaiReasoningEffort : esforcoDeRaciocinioOpenAI();
  const openRouterCache =
    opts?.openrouterPromptCache ?? process.env.OPENROUTER_PROMPT_CACHE?.trim().toLowerCase() !== 'off';
  const contain = (endpoint: string): typeof fetch => fetchDoProvedor(endpoint, extra);
  return {
    anthropic: (apiKey, modelId) =>
      createAnthropic({ apiKey, fetch: contain(ANTHROPIC_ENDPOINT) })(modelId),
    openai: (apiKey, modelId) => {
      const contained = contain(OPENAI_ENDPOINT);
      const fetchFinal =
        openAIEffort && modeloOpenAIRaciocina(modelId)
          ? withReasoningEffort(contained, modelAcceptedEffort(modelId, openAIEffort))
          : contained;
      return createOpenAI({ apiKey, fetch: fetchFinal })(modelId);
    },

    [PROVEDOR_POR_ASSINATURA]: (apiKey, modelId) =>
      createOpenAI({
        apiKey,
        baseURL: OPENAI_CODEX_ENDPOINT,
        fetch: contain(OPENAI_CODEX_ENDPOINT),
      })(modelId),
    google: (apiKey, modelId) =>
      createGoogleGenerativeAI({ apiKey, fetch: contain(GOOGLE_ENDPOINT) })(modelId),
    /**
     * O `baseUrl` do painel é honrado aqui, e a allowlist do egress passa a ser
     * a DELE — não a da OpenRouter mais um furo.
     */
    openrouter: (apiKey, modelId, baseUrl, cache) => {
      const endpoint = baseUrl ?? OPENROUTER_ENDPOINT;


      const contained = contain(endpoint);
      const provider = createOpenAI({
        apiKey,
        baseURL: endpoint,
        headers: cabecalhosDeAtribuicaoOpenRouter(),
        fetch:
          cache && openRouterCache && ehOpenRouterOficial(baseUrl)
            ? comCacheDaAnthropicNoOpenRouter(contained, cache)
            : contained,
      });


      return provider.chat(modelId);
    },

    deepseek: (apiKey, modelId, baseUrl) => {
      const endpoint = baseUrl ?? DEEPSEEK_ENDPOINT;
      const contained = contain(endpoint);
      const fetchFinal =
        opts?.deepseekThinking === 'disabled' ? withReasoningOff(contained) : contained;
      return createOpenAI({ apiKey, baseURL: endpoint, fetch: fetchFinal })(modelId);
    },
    /**
     * Requesty: roteador OpenAI-compatível, com `base_url` próprio pela mesma
     * razão da OpenRouter (a allowlist do egress segue o endpoint escolhido). …
     */
    requesty: (apiKey, modelId, baseUrl) => {
      const endpoint = baseUrl ?? REQUESTY_ENDPOINT;
      return createOpenAI({ apiKey, baseURL: endpoint, fetch: contain(endpoint) }).chat(modelId);
    },
    /**
     * Provedor personalizado (#1642): o endpoint É DO OPERADOR e vem na
     * credencial (`ai_provider_credentials.base_url`), através de …
     */
    custom: (apiKey, modelId, baseUrl) => {
      if (!baseUrl) {
        throw new Error(
          "custom_provider_sem_base_url: add the address (base URL) to the custom provider's credential",
        );
      }
      return createOpenAI({
        apiKey,
        baseURL: baseUrl,
        fetch: fetchParaDestinoDaOrganizacao(contain(baseUrl)),


        headers: { Accept: 'application/json' },
      }).chat(modelId);
    },
  };
}


type GenerateMock = NonNullable<ConstructorParameters<typeof MockLanguageModelV3>[0]>['doGenerate'];

export function createFakeRegistry(
  fromGenerate?: GenerateMock,
  opts?: { text?: string },
): ProviderRegistry {
  const factory = (_apiKey: string, modelId: string): LanguageModel =>
    new MockLanguageModelV3({
      modelId,
      doGenerate:
        fromGenerate ??
        {
          content: [{ type: 'text', text: opts?.text ?? 'ok' }],
          finishReason: { unified: 'stop' as const, raw: undefined },
          usage: {
            inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 1, text: 1, reasoning: 0 },
          },
          warnings: [],
        },
    });
  return { anthropic: factory, fake: factory };
}
