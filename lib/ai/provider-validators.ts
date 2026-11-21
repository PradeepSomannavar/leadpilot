/** Pings síncronos para validar API keys BYO de provedores LLM. */
import { baseDaApiDoJev } from "@/lib/ai/decisao/cliente";
import { caminhoDaProva, ORIGEM_PADRAO, type OrigemDoJev } from "@/lib/ai/decisao/origem";
import { PROVEDOR_POR_ASSINATURA, type ProvedorComChave } from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { motivoDaRecusaDeDestino } from "@/lib/automation/destinos-internos-autorizados";
import { env } from "@/lib/env";

export interface ValidationOk {
  ok: true;
  models: string[];
}

export interface ValidationFail {
  ok: false;
  error: string;
}

export type ValidationResult = ValidationOk | ValidationFail;

/** Os provedores de SERVIÇO (voz, hoje) cuja chave este arquivo sabe validar. */
export type ServiceProvider = (typeof PROVEDORES_DE_SERVICO)[number]["id"];

const TIMEOUT_MS = 5000;
/** Só do provedor personalizado — ver `validateCustomKey`. */
const TIMEOUT_MS_CUSTOM = 10000;

async function timedFetch(url: string, init: RequestInit, timeoutMs: number = TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function validateAnthropicKey(apiKey: string): Promise<ValidationResult> {
  try {
    const res = await timedFetch("https://api.anthropic.com/v1/models", {
      method: "GET",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { data?: { id: string }[] };
    const models = (json.data ?? []).map((m) => m.id).filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

export async function validateOpenAIKey(apiKey: string): Promise<ValidationResult> {
  try {
    const res = await timedFetch("https://api.openai.com/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { data?: { id: string }[] };
    const models = (json.data ?? []).map((m) => m.id).filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

export async function validateGoogleKey(apiKey: string): Promise<ValidationResult> {
  // Google Generative Language API — listModels com api key em query string é o
  // único endpoint público de discovery.
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(
      apiKey,
    )}`;
    const res = await timedFetch(url, { method: "GET" });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { models?: { name?: string }[] };
    const models = (json.models ?? [])
      .map((m) => (m.name ?? "").replace(/^models\//, ""))
      .filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * OpenRouter expõe `/api/v1/key` (metadados da própria chave) e `/api/v1/models`
 * (catálogo).
 */

/** A base do OpenRouter, lida da MESMA fonte que o resto do código lê (`env`). */
function baseDaOpenRouter(): string {
  const configurada = (env.OPENROUTER_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return configurada || "https://openrouter.ai/api/v1";
}

export async function validateOpenRouterKey(apiKey: string): Promise<ValidationResult> {
  try {
    const base = baseDaOpenRouter();
    const isCustomBase = !!(env.OPENROUTER_BASE_URL ?? "").trim();

    const auth = await timedFetch(`${base}/key`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (auth.status === 401 || auth.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    // Quando uma OPENROUTER_BASE_URL customizada está configurada (gateway OpenAI-compatível próprio,
    // vLLM, LiteLLM etc), o endpoint proprietário `/key` da OpenRouter geralmente não existe e retorna 404. …
    if (auth.status === 404 && isCustomBase) {
      const res = await timedFetch(`${base}/models`, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.status === 401 || res.status === 403) {
        return { ok: false, error: "auth_failed_401" };
      }
      if (!res.ok) {
        return { ok: false, error: `provider_status_${res.status}` };
      }
      const json = (await res.json()) as { data?: { id?: string }[] };
      const models = (json.data ?? []).map((m) => m.id ?? "").filter(Boolean);
      return { ok: true, models };
    }
    if (!auth.ok) {
      return { ok: false, error: `provider_status_${auth.status}` };
    }

    const res = await timedFetch(`${base}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) return { ok: true, models: [] };

    const json = (await res.json()) as { data?: { id?: string }[] };
    const models = (json.data ?? []).map((m) => m.id ?? "").filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * A DeepSeek é OpenAI-compatível e o `GET /models` dela EXIGE a credencial —
 * diferente do catálogo público da OpenRouter, que responde 200 para qualquer …
 */
export async function validateDeepSeekKey(apiKey: string): Promise<ValidationResult> {
  try {
    const res = await timedFetch("https://api.deepseek.com/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { data?: { id: string }[] };
    const models = (json.data ?? []).map((m) => m.id).filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * A Requesty prova a chave pelo `GET /v1/models` AUTENTICADO: chave inválida
 * devolve 403 (medido), chave boa devolve 200 com os modelos que a conta pode …
 */
export async function validateRequestyKey(apiKey: string): Promise<ValidationResult> {
  try {
    const res = await timedFetch("https://router.requesty.ai/v1/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { data?: { id?: string }[] };
    const models = (json.data ?? []).map((m) => m.id ?? "").filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * O Jev (TypeSafe AI) prova a chave pelo `GET /v1/models`, que EXIGE a
 * credencial (medido:
 */
export async function validateTypeSafeKey(
  apiKey: string,
  origem: OrigemDoJev = ORIGEM_PADRAO,
): Promise<ValidationResult> {
  try {
    const res = await timedFetch(`${baseDaApiDoJev(origem)}${caminhoDaProva(origem)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    // A prova da OpenRouter não devolve catálogo, e o catálogo dela não é a
    // lista do Jev:
    if (origem === "openrouter") return { ok: true, models: [] };
    const json = (await res.json()) as { models?: { name?: string }[] };
    const models = (json.models ?? []).map((m) => m.name ?? "").filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * O provedor personalizado (#1642) não tem endpoint canônico: o endereço vem
 * da credencial (`ai_provider_credentials.base_url`) e é ele quem recebe a …
 */
export async function validateCustomKey(
  apiKey: string,
  baseUrl?: string,
): Promise<ValidationResult> {
  const base = (baseUrl ?? "").trim().replace(/\/+$/, "");
  if (base === "") return { ok: false, error: "base_url_ausente" };
  if (!/^https?:\/\//i.test(base)) return { ok: false, error: "base_url_invalida" };
  // O endereço é escolha de uma ORGANIZAÇÃO e quem chama é o servidor:
  const recusa = await motivoDaRecusaDeDestino(base, "organizacao");
  if (recusa) return { ok: false, error: recusa };
  try {
    const res = await timedFetch(`${base}/models`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      // Redirect não é seguido: um endpoint público que responde 3xx para a
      // rede interna furaria a régua acima.
      redirect: "manual",
    }, TIMEOUT_MS_CUSTOM);
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, error: "unsafe_url:redirect_not_followed" };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { data?: { id?: string }[]; models?: { id?: string }[] };
    // OpenAI e quase todo gateway servem `{ data: [{ id }] }`; alguns servem
    // `{ models: [{ id }] }`.
    const modelos = json.data ?? json.models ?? [];
    const models = modelos.map((m) => m.id ?? "").filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

/**
 * Valida a CHAVE de qualquer natureza — de quem conversa E de quem só decide (o
 * Jev). Chave é chave: as duas se cadastram na mesma tela.
 */
/**
 * ElevenLabs — `/v1/voices` exige a chave (não é endpoint público, ao
 * contrário do catálogo da OpenRouter) e devolve as vozes da conta, que é …
 */
export async function validateElevenLabsKey(apiKey: string): Promise<ValidationResult> {
  try {
    const res = await timedFetch("https://api.elevenlabs.io/v1/voices", {
      method: "GET",
      headers: { "xi-api-key": apiKey },
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: "auth_failed_401" };
    }
    if (!res.ok) {
      return { ok: false, error: `provider_status_${res.status}` };
    }
    const json = (await res.json()) as { voices?: { voice_id?: string }[] };
    const models = (json.voices ?? []).map((v) => v.voice_id ?? "").filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.name : "network_error" };
  }
}

export function validateProviderKey(
  // A credencial dos dois mundos (chat e serviço) mora na mesma tabela.
  provider: ProvedorComChave | ServiceProvider,
  apiKey: string,
  baseUrl?: string,
): Promise<ValidationResult> {
  switch (provider) {
    case "anthropic":
      return validateAnthropicKey(apiKey);
    case "openai":
      return validateOpenAIKey(apiKey);
    case "google":
      return validateGoogleKey(apiKey);
    case "openrouter":
      return validateOpenRouterKey(apiKey);
    case "deepseek":
      return validateDeepSeekKey(apiKey);
    case "elevenlabs":
      return validateElevenLabsKey(apiKey);
    case "requesty":
      return validateRequestyKey(apiKey);
    case "custom":
      return validateCustomKey(apiKey, baseUrl);
    case "typesafe":
      return validateTypeSafeKey(apiKey);
    case PROVEDOR_POR_ASSINATURA:
      // NÃO É CHAVE. Este provedor nasce do login por PKCE no painel de
      // Credenciais, e a linha que ele grava em `ai_provider_credentials` guarda …
      return Promise.resolve({
        ok: false,
        error:
          'assinatura_pelo_login: this credential isn\'t a key — connect the ChatGPT account in this company\'s Credentials panel.',
      });
    default: {
      // Sem `never` aqui: o tipo é derivado das listas, e elas
      // crescem sem que este arquivo saiba.
      return Promise.resolve({ ok: false, error: `unknown_provider:${provider}` });
    }
  }
}
