/**
 * Registro de providers da camada agnóstica. ÚNICO lugar (junto do resto de
 * edge/llm/) onde SDK de vendor é importado.
 */
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';

import { PROVEDOR_POR_ASSINATURA } from '@/lib/ai/pontos/provedores';
import { fetchParaDestinoDaOrganizacao } from '@/lib/automation/destinos-internos-autorizados';

import { allowlistedFetch, buildAllowlist } from '../egress';
import { comCacheDaAnthropicNoOpenRouter, type CacheDaChamada } from './cache-da-openrouter';

/**
 * provider name → (chave BYOK da org, id do modelo, endpoint opcional, cache
 * opcional) → modelo pronto para generateText.
 */
export type ProviderRegistry = Record<
  string,
  (apiKey: string, modelId: string, baseUrl?: string, cache?: CacheDaChamada) => LanguageModel
>;

/** Endpoint canônico do provider Anthropic (baseURL default do @ai-sdk/anthropic). */
const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com';
const OPENAI_ENDPOINT = 'https://api.openai.com';
const GOOGLE_ENDPOINT = 'https://generativelanguage.googleapis.com';
/**
 * A OpenRouter fala a API da OpenAI, então o provider `@ai-sdk/openai` conversa
 * com ela sem dependência nova — e os ids dela já vêm no formato …
 */
export const OPENROUTER_ENDPOINT = process.env.OPENROUTER_BASE_URL?.trim() || 'https://openrouter.ai/api/v1';

/**
 * O endereço da chamada é a OpenRouter OFICIAL? Resolvido igual à fábrica
 * (`baseUrl ?? OPENROUTER_ENDPOINT`), porque OPENROUTER_BASE_URL e o painel …
 */
export function ehOpenRouterOficial(baseUrl?: string): boolean {
  try {
    return new URL(baseUrl ?? OPENROUTER_ENDPOINT).hostname === 'openrouter.ai';
  } catch {
    // Endereço que nem é URL não é a OpenRouter oficial — a fábrica erra sozinha depois.
    return false;
  }
}

/**
 * A DeepSeek também fala a API da OpenAI — mesma fábrica, mesmo formato de
 * payload, sem SDK novo.
 */
export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com';

/** A Requesty é um roteador OpenAI-compatível como a OpenRouter: */
export const REQUESTY_ENDPOINT = 'https://router.requesty.ai/v1';

/** O endpoint do CODEX — o mesmo login do ChatGPT, falando a API de resposta. */
export const OPENAI_CODEX_ENDPOINT = 'https://api.openai.com/v1';

/** Endpoint oficial de catálogo para tokens de Sign in with ChatGPT. */
export const OPENAI_MODELS_ENDPOINT = 'https://api.openai.com/v1/models';

/** Cabeçalhos OPCIONAIS de atribuição da OpenRouter. */
export function cabecalhosDeAtribuicaoOpenRouter(): Record<string, string> | undefined {
  const url = process.env.OPENROUTER_APP_URL?.trim();
  const titulo = process.env.OPENROUTER_APP_TITLE?.trim();
  const headers: Record<string, string> = {};
  if (url) headers['HTTP-Referer'] = url;
  if (titulo) headers['X-Title'] = titulo;
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/**
 * Toggle do raciocínio (thinking) da DeepSeek — knob DEEPSEEK_THINKING.
 * `'provider'` preserva o default do provedor (raciocínio LIGADO);
 */
export type RaciocinioDeepseek = 'provider' | 'disabled';

/**
 * Desliga o raciocínio da DeepSeek no CORPO do request — sem tocar em prompt,
 * tools, temperatura ou qualquer outro parâmetro da chamada.
 */
function comRaciocinioDesligado(inner: typeof fetch): typeof fetch {
  return (input, init) => {
    const corpo = init?.body;
    if (typeof corpo === 'string') {
      try {
        const json = JSON.parse(corpo) as Record<string, unknown>;
        const reasoningBruto = json['reasoning'];
        const reasoning =
          reasoningBruto !== null && typeof reasoningBruto === 'object'
            ? (reasoningBruto as Record<string, unknown>)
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

/**
 * Esforço de raciocínio das chamadas DIRETAS à OpenAI — knob
 * OPENAI_REASONING_EFFORT (opcional;
 */
export type EsforcoDeRaciocinioOpenAI = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
const ESFORCOS_OPENAI: readonly EsforcoDeRaciocinioOpenAI[] = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

export function esforcoDeRaciocinioOpenAI(
  valor: string | undefined = process.env.OPENAI_REASONING_EFFORT,
): EsforcoDeRaciocinioOpenAI | null {
  const v = valor?.trim().toLowerCase();
  if (!v) return null;
  if (!(ESFORCOS_OPENAI as readonly string[]).includes(v)) {
    throw new Error(`invalid OPENAI_REASONING_EFFORT — use ${ESFORCOS_OPENAI.join(', ')} (or leave it empty)`);
  }
  return v as EsforcoDeRaciocinioOpenAI;
}

/**
 * Famílias de raciocínio da OpenAI: `o1`/`o3`/`o4-…`, `gpt-5…` e `gpt-6…` — menos
 * as variantes `-chat`, que não raciocinam. Fora daqui o knob não injeta nada.
 */
export function modeloOpenAIRaciocina(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return /^(o\d|gpt-5|gpt-6)/.test(id) && !id.includes('chat');
}

/**
 * Da linha 6 em diante nenhum modelo lista `minimal`, e só `gpt-6-luna`, `gpt-6-sol` e
 * `gpt-6.1-terra` listam `none` (doc oficial de cada id em 11/10/2026:
 */
function esforcoAceitoPeloModelo(
  modelId: string,
  esforco: EsforcoDeRaciocinioOpenAI,
): EsforcoDeRaciocinioOpenAI {
  if (esforco !== 'none' && esforco !== 'minimal') return esforco;
  const id = modelId.toLowerCase();
  const major = /^gpt-(\d+)/.exec(id)?.[1];
  if (major === undefined || Number(major) < 6) return esforco;
  const aceitaNone = id === 'gpt-6-luna' || id === 'gpt-6-sol' || id === 'gpt-6.1-terra';
  return aceitaNone ? 'none' : 'low';
}

/** Injeta `reasoning.effort` no corpo, preservando o resto de `reasoning` e da chamada. */
function comEsforcoDeRaciocinio(inner: typeof fetch, esforco: EsforcoDeRaciocinioOpenAI): typeof fetch {
  return (input, init) => {
    const corpo = init?.body;
    if (typeof corpo === 'string') {
      try {
        const json = JSON.parse(corpo) as Record<string, unknown>;
        const bruto = json['reasoning'];
        const reasoning = bruto !== null && typeof bruto === 'object' ? (bruto as Record<string, unknown>) : {};
        if (typeof reasoning['effort'] === 'string') return inner(input, init);
        return inner(input, { ...init, body: JSON.stringify({ ...json, reasoning: { ...reasoning, effort: esforco } }) });
      } catch {
        // Corpo não-JSON: repassa intacto — um ajuste de tuning nunca derruba a chamada.
      }
    }
    return inner(input, init);
  };
}

/** Mesmo transporte contido para chat e serviços do provedor, inclusive redirects. */
export function fetchDoProvedor(endpoint: string, allowedHosts: readonly string[] = []): typeof fetch {
  const allow = buildAllowlist([endpoint, ...allowedHosts]);
  return (input, init) => {
    const url = typeof input === 'string' || input instanceof URL ? input : input.url;
    return allowlistedFetch(url, init, { allowlist: allow });
  };
}

/**
 * Providers reais do lançamento. Sonnet (Anthropic) é o default RECOMENDADO —
 * recomendação vive em .env.example/docs; o id do modelo é sempre config da org.
 */
export function createDefaultRegistry(opts?: {
  allowedHosts?: string[];
  /**
   * Knob DEEPSEEK_THINKING aplicado à fábrica da DeepSeek (e SÓ a ela — a
   * fábrica é dela). Ausente = 'provider' = nada é injetado.
   */
  deepseekThinking?: RaciocinioDeepseek;
  /** Knob OPENAI_REASONING_EFFORT; ausente = lido do ambiente. `null` = não injeta. */
  openaiReasoningEffort?: EsforcoDeRaciocinioOpenAI | null;
  /**
   * Knob OPENROUTER_PROMPT_CACHE; ausente = lido do ambiente. Lido de
   * `process.env`, como OPENAI_REASONING_EFFORT, e não por `llmEdgeConfigFromEnv` …
   */
  openrouterPromptCache?: boolean;
}): ProviderRegistry {
  const extra = opts?.allowedHosts ?? [];
  const esforcoOpenAI =
    opts?.openaiReasoningEffort !== undefined ? opts.openaiReasoningEffort : esforcoDeRaciocinioOpenAI();
  const cacheNaOpenRouter =
    opts?.openrouterPromptCache ?? process.env.OPENROUTER_PROMPT_CACHE?.trim().toLowerCase() !== 'off';
  const contain = (endpoint: string): typeof fetch => fetchDoProvedor(endpoint, extra);
  return {
    anthropic: (apiKey, modelId) =>
      createAnthropic({ apiKey, fetch: contain(ANTHROPIC_ENDPOINT) })(modelId),
    openai: (apiKey, modelId) => {
      const contido = contain(OPENAI_ENDPOINT);
      const fetchFinal =
        esforcoOpenAI && modeloOpenAIRaciocina(modelId)
          ? comEsforcoDeRaciocinio(contido, esforcoAceitoPeloModelo(modelId, esforcoOpenAI))
          : contido;
      return createOpenAI({ apiKey, fetch: fetchFinal })(modelId);
    },
    /**
     * A ASSINATURA (#1639) — mesma fábrica da OpenAI, outro destino e outro
     * segredo:
     */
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
      // O embrulho fica POR FORA da contenção: o pedido modificado continua
      // passando pela allowlist. Gateway do operador nunca recebe campo novo.
      const contido = contain(endpoint);
      const provider = createOpenAI({
        apiKey,
        baseURL: endpoint,
        headers: cabecalhosDeAtribuicaoOpenRouter(),
        fetch:
          cache && cacheNaOpenRouter && ehOpenRouterOficial(baseUrl)
            ? comCacheDaAnthropicNoOpenRouter(contido, cache)
            : contido,
      });
      // Chat Completions, NÃO Responses: a OpenRouter fala a API da OpenAI
      // (chat/completions).
      return provider.chat(modelId);
    },
    /**
     * DeepSeek é OpenAI-compatível e aceita um `base_url` próprio pela mesma
     * razão da OpenRouter:
     */
    deepseek: (apiKey, modelId, baseUrl) => {
      const endpoint = baseUrl ?? DEEPSEEK_ENDPOINT;
      const contido = contain(endpoint);
      const fetchFinal =
        opts?.deepseekThinking === 'disabled' ? comRaciocinioDesligado(contido) : contido;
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
        // Gateway OpenAI-compatível (9Router, LiteLLM...) pode assumir streaming quando o
        // pedido não traz `stream`;
        headers: { Accept: 'application/json' },
      }).chat(modelId);
    },
  };
}

/**
 * Registry FAKE para testes: provider 'anthropic' (e alias 'fake') respondendo
 * com o MockLanguageModelV3 do SDK v6 instalado — zero rede, zero chave real. …
 */
type MockDoGenerate = NonNullable<ConstructorParameters<typeof MockLanguageModelV3>[0]>['doGenerate'];

export function createFakeRegistry(
  doGenerate?: MockDoGenerate,
  opts?: { text?: string },
): ProviderRegistry {
  const factory = (_apiKey: string, modelId: string): LanguageModel =>
    new MockLanguageModelV3({
      modelId,
      doGenerate:
        doGenerate ??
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
