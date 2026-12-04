


export type PaisDoProvedor = "US" | "CN" | "UE" | "operador" | "desconhecido";


export type PaisDaSede = Exclude<PaisDoProvedor, "desconhecido" | "operador">;


export const NOME_DO_PAIS: Record<Exclude<PaisDoProvedor, "desconhecido" | "operador">, string> = {
  US: "United States",
  CN: "China",
  UE: "European Union",
};


export interface ProvedorSuportado {
  id: string;

  rotulo: string;

  pais: PaisDoProvedor;

  sede: PaisDaSede | null;

  paisDeclarado: PaisDaSede | null;

  quandoUsar: string;

  aceitaEndpointProprio: boolean;

  catalogoSincronizavel: boolean;

  ondePegarAChave: string;

  prefixoDaChave: string;

  fonteDoPais: { url: string; consultadoEm: string } | null;
}


export const PROVEDOR_POR_ASSINATURA = "openai-assinatura";

export const PROVEDORES = [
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
    id: PROVEDOR_POR_ASSINATURA,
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
] as const satisfies readonly ProvedorSuportado[];




export const IDS_DE_PROVEDOR = PROVEDORES.map((p) => p.id) as unknown as readonly [
  (typeof PROVEDORES)[number]["id"],
  ...(typeof PROVEDORES)[number]["id"][],
];

export const PROVEDOR_POR_ID: ReadonlyMap<string, ProvedorSuportado> = new Map(
  PROVEDORES.map((p) => [p.id, p]),
);

export function ehProvedorSuportado(id: string): boolean {
  return PROVEDOR_POR_ID.has(id);
}


export const PROVEDORES_DE_DECISAO = [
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
] as const satisfies readonly ProvedorSuportado[];

export const IDS_DE_PROVEDOR_DE_DECISAO = PROVEDORES_DE_DECISAO.map(
  (p) => p.id,
) as unknown as readonly [
  (typeof PROVEDORES_DE_DECISAO)[number]["id"],
  ...(typeof PROVEDORES_DE_DECISAO)[number]["id"][],
];


export const PROVEDORES_COM_CHAVE = [...PROVEDORES, ...PROVEDORES_DE_DECISAO] as const;


export type ProvedorComChave =
  | (typeof PROVEDORES_COM_CHAVE)[number]["id"]
  | typeof PROVEDOR_POR_ASSINATURA;

export const IDS_COM_CHAVE = PROVEDORES_COM_CHAVE.map((p) => p.id) as unknown as readonly [
  ProvedorComChave,
  ...ProvedorComChave[],
];

export function ehProvedorDeDecisao(id: string): boolean {
  return (IDS_DE_PROVEDOR_DE_DECISAO as readonly string[]).includes(id);
}


export function rotuloDoProvedor(id: string): string | undefined {
  return PROVEDORES_COM_CHAVE.find((p) => p.id === id)?.rotulo;
}
