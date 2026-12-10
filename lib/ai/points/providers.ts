


export type ProviderCountry = "US" | "CN" | "UE" | "operador" | "desconhecido";


export type HeadquartersCountry = Exclude<ProviderCountry, "desconhecido" | "operador">;


export const COUNTRY_NAME: Record<Exclude<ProviderCountry, "desconhecido" | "operador">, string> = {
  US: "United States",
  CN: "China",
  UE: "European Union",
};


export interface SupportedProvider {
  id: string;

  rotulo: string;

  pais: ProviderCountry;

  sede: HeadquartersCountry | null;

  paisDeclarado: HeadquartersCountry | null;

  quandoUsar: string;

  aceitaEndpointProprio: boolean;

  catalogoSincronizavel: boolean;

  ondePegarAChave: string;

  prefixoDaChave: string;

  fonteDoPais: { url: string; consultadoEm: string } | null;
}


export const SUBSCRIPTION_PROVIDER = "openai-assinatura";

export const CONVERSATION_PROVIDERS = [
  {
    id: "anthropic",
    rotulo: "Anthropic (Claude)",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "The recommended default for talking with the customer: it's the one that best follows long instructions and uses the CRM's tools.",
    aceitaEndpointProprio: false,
    catalogoSincronizavel: false,
    ondePegarAChave: "https://console.anthropic.com/settings/keys",
    prefixoDaChave: "sk-ant-…",
  },
  {
    id: "openai",
    rotulo: "OpenAI (GPT)",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "By default, it transcribes audio. To index material, an OpenAI or OpenRouter key serves the same embedding model.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: false,
    ondePegarAChave: "https://platform.openai.com/api-keys",
    prefixoDaChave: "sk-…",
  },
  {
    id: SUBSCRIPTION_PROVIDER,
    rotulo: "OpenAI through the subscription (ChatGPT)",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "Connect your personal ChatGPT account within the subscription's limits; for high-volume operation, prefer an organization API key. The organization's own key can serve as a fallback.",


    aceitaEndpointProprio: false,
    catalogoSincronizavel: false,


    ondePegarAChave: "https://chatgpt.com/",


    prefixoDaChave: "connected through login — no key to paste",
  },
  {
    id: "google",
    rotulo: "Google (Gemini)",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "An alternative with a very long context and low cost for classification tasks.",
    aceitaEndpointProprio: false,
    catalogoSincronizavel: false,
    ondePegarAChave: "https://aistudio.google.com/apikey",
    prefixoDaChave: "AIza…",
  },
  {
    id: "openrouter",
    rotulo: "OpenRouter",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "A single key gives access to hundreds of models from dozens of makers, including free ones. It's the simplest way to experiment without opening an account with each provider.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: true,
    ondePegarAChave: "https://openrouter.ai/keys",
    prefixoDaChave: "sk-or-…",
  },
  {
    id: "deepseek",
    rotulo: "DeepSeek",

    pais: "CN",
    sede: "CN",
    paisDeclarado: "CN",
    fonteDoPais: {
      url: "https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html",
      consultadoEm: "2026-11-12",
    },
    quandoUsar:
      "Very cheap, and it automatically discounts the repeated part of the conversation without you configuring anything — the cost drops for anyone working from a script that doesn't change.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: true,
    ondePegarAChave: "https://platform.deepseek.com/api_keys",
    prefixoDaChave: "sk-…",
  },
  {
    id: "requesty",
    rotulo: "Requesty",


    pais: "desconhecido",
    sede: null,
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "A single key for hundreds of models from several makers, with the option to keep traffic in Europe. Good for comparing models without opening an account with each provider.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: true,
    ondePegarAChave: "https://app.requesty.ai/api-keys",
    prefixoDaChave: "rqsty-…",
  },
  {
    id: "custom",
    rotulo: "Custom provider (OpenAI-compatible)",


    pais: "operador",
    sede: null,
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "Your own endpoint that speaks the OpenAI API — OmniRouter, 9Router, a hosted LiteLLM, or a corporate proxy, at a public address. You provide the address (base URL) and the key, and the CRM talks to it the same way it talks to OpenAI.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: false,


    ondePegarAChave: "https://docs.example/provedor-personalizado",
    prefixoDaChave: "sk-…",
  },
] as const satisfies readonly SupportedProvider[];




export const PROVIDER_IDS = CONVERSATION_PROVIDERS.map((p) => p.id) as unknown as readonly [
  (typeof CONVERSATION_PROVIDERS)[number]["id"],
  ...(typeof CONVERSATION_PROVIDERS)[number]["id"][],
];

export const PROVIDER_BY_ID: ReadonlyMap<string, SupportedProvider> = new Map(
  CONVERSATION_PROVIDERS.map((p) => [p.id, p]),
);

export function isSupportedProvider(id: string): boolean {
  return PROVIDER_BY_ID.has(id);
}


export const DECISION_PROVIDERS = [
  {
    id: "typesafe",
    rotulo: "Jev (TypeSafe AI)",


    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "Doesn't talk to the customer: it makes quick, cheap decisions — like noticing if the customer is upset — usually in under a second. It works alongside your main AI.",
    aceitaEndpointProprio: false,
    catalogoSincronizavel: false,
    ondePegarAChave: "https://console.typesafe.ai/keys",
    prefixoDaChave: "apikey_…",
  },
] as const satisfies readonly SupportedProvider[];

export const DECISION_PROVIDER_IDS = DECISION_PROVIDERS.map(
  (p) => p.id,
) as unknown as readonly [
  (typeof DECISION_PROVIDERS)[number]["id"],
  ...(typeof DECISION_PROVIDERS)[number]["id"][],
];


export const PROVIDERS_WITH_KEYS = [...CONVERSATION_PROVIDERS, ...DECISION_PROVIDERS] as const;


export type ProviderWithKey =
  | (typeof PROVIDERS_WITH_KEYS)[number]["id"]
  | typeof SUBSCRIPTION_PROVIDER;

export const IDS_WITH_KEYS = PROVIDERS_WITH_KEYS.map((p) => p.id) as unknown as readonly [
  ProviderWithKey,
  ...ProviderWithKey[],
];

export function isDecisionProvider(id: string): boolean {
  return (DECISION_PROVIDER_IDS as readonly string[]).includes(id);
}


export function providerLabel(id: string): string | undefined {
  return PROVIDERS_WITH_KEYS.find((p) => p.id === id)?.rotulo;
}
