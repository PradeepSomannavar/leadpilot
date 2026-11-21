/** OS PROVEDORES QUE O SISTEMA SABE USAR — a lista que substituiu o CHECK. */

/**
 * Onde fica a empresa que recebe o dado — o que a cláusula de transferência
 * internacional do documento do operador imprime (#4520).
 */
export type PaisDoProvedor = "US" | "CN" | "UE" | "operador" | "desconhecido";

/**
 * País de verdade — o que a sede de uma empresa e a declaração de
 * processamento podem ser. `desconhecido`/`operador` ficam de
 */
export type PaisDaSede = Exclude<PaisDoProvedor, "desconhecido" | "operador">;

/** O NOME do país como o contrato escreve — não é ISO-3166 de tela. */
export const NOME_DO_PAIS: Record<Exclude<PaisDoProvedor, "desconhecido" | "operador">, string> = {
  US: "United States",
  CN: "China",
  UE: "European Union",
};

/** Como a chave daquele provedor é validada e o que a tela precisa pedir. */
export interface ProvedorSuportado {
  id: string;
  /** Nome como o operador conhece. */
  rotulo: string;
  /**
   * O código que as superfícies IMPRIMEM: a declaração de processamento quando
   * ela existe (`paisDeclarado`), senão a sede registrada (`sede`), senão …
   */
  pais: PaisDoProvedor;
  /**
   * A SEDE registrada por este catálogo (#4588) — onde fica a empresa que
   * recebe o texto. Não é declaração sobre a região de processamento:
   */
  sede: PaisDaSede | null;
  /**
   * A DECLARAÇÃO do provedor sobre onde o texto é processado (#4588) — `null`
   * quando ele não publica essa informação, que é o caso da maioria.
   */
  paisDeclarado: PaisDaSede | null;
  /** Uma frase sobre quando escolher este, para quem não acompanha o mercado. */
  quandoUsar: string;
  /**
   * O provedor aceita apontar para outro endpoint (é OpenAI-compatível)? É o
   * que habilita gateway próprio e, no roteiro, modelo local.
   */
  aceitaEndpointProprio: boolean;
  /** O catálogo de modelos vem de uma API pública que dá para sincronizar? */
  catalogoSincronizavel: boolean;
  /** Onde o operador pega a chave — a tela mostra o link. */
  ondePegarAChave: string;
  /** Como a chave começa — vira placeholder do campo, para a pessoa reconhecer que copiou a coisa certa. */
  prefixoDaChave: string;
  /**
   * PROVENIÊNCIA da declaração de processamento (#4518/#4519/#4588): a URL do
   * documento público da empresa e a data em que ele foi consultado.
   */
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

/** O LOGIN POR ASSINATURA (#1639) — vocabulário da credencial E da conversa. */
export const PROVEDOR_POR_ASSINATURA = "openai-assinatura";

export const PROVEDORES = [
  {
    id: "anthropic",
    rotulo: "Anthropic (Claude)",
    // Sede da Anthropic PBC, em São Francisco — quem a cláusula 9 nomeia como
    // recebedor do dado.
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
    // OpenAI, em São Francisco. A data residency é declarada por PROJETO/REGIÃO
    // (EUA, Europa, Reino Unido, Japão…), não por API:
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
    // A assinatura é da OpenAI: mesma sede do `openai`, o dado sai para a mesma
    // empresa. A residência por projeto do `openai` é da API;
    pais: "US",
    sede: "US",
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "Connect your personal ChatGPT account within the subscription's limits; for high-volume operation, prefer an organization API key. The organization's own key can serve as a fallback.",
    // A assinatura não se aponta para outro endereço nem sincroniza catálogo:
    // o endpoint é o da própria OpenAI e o modelo vem do que a conta tem.
    aceitaEndpointProprio: false,
    catalogoSincronizavel: false,
    // Não existe chave a copiar aqui: quem conecta é o painel de Credenciais
    // desta instalação (Sign in with ChatGPT por PKCE).
    ondePegarAChave: "https://chatgpt.com/",
    // Placeholder do campo de chave, que para este provedor não tem o que
    // colar: o texto já diz a recusa antes de a pessoa tentar.
    prefixoDaChave: "connected through login — no key to paste",
  },
  {
    id: "google",
    rotulo: "Google (Gemini)",
    // Google LLC, em Mountain View. A Gemini Developer API não publica a lista
    // de países de processamento (região explícita só no Vertex AI, que não é o …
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
    // OpenRouter, Inc., nos Estados Unidos. O roteamento escolhe o provedor por
    // MODELO, então onde o texto é processado varia a cada chamada — o que se …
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
    // DeepSeek (Hangzhou DeepSeek Artificial Intelligence), na China.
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
    // NÃO DECLARADO, e de propósito: a Requesty oferece manter o tráfego na
    // Europa (`quandoUsar` acima), mas o país da empresa que responde a API …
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
    // O endpoint é do próprio operador (gateway, LiteLLM, proxy corporativo):
    // não há terceiro a nomear, e o dado fica no servidor dele.
    pais: "operador",
    sede: null,
    paisDeclarado: null,
    fonteDoPais: null,
    quandoUsar:
      "Your own endpoint that speaks the OpenAI API — OmniRouter, 9Router, a hosted LiteLLM, or a corporate proxy, at a public address. You provide the address (base URL) and the key, and the CRM talks to it the same way it talks to OpenAI.",
    aceitaEndpointProprio: true,
    catalogoSincronizavel: false,
    // O provedor personalizado NÃO tem portal de chave — quem emite a chave é
    // o gateway do próprio operador.
    ondePegarAChave: "https://docs.example/provedor-personalizado",
    prefixoDaChave: "sk-…",
  },
] as const satisfies readonly ProvedorSuportado[];
// `as const satisfies` e não anotação de tipo: a anotação apagaria os literais
// e `Provider` viraria `string`, deixando o compilador aceitar qualquer texto …

/** Só os ids, na forma que o `z.enum` exige (tupla não-vazia de literais). */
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

/** OS PROVEDORES QUE TÊM CHAVE MAS NÃO CONVERSAM — lista IRMÃ, não um campo. */
export const PROVEDORES_DE_DECISAO = [
  {
    id: "typesafe",
    rotulo: "Jev (TypeSafe AI)",
    // A mesma empresa que a política de privacidade já nomeia: TypeSafe AI, nos
    // Estados Unidos. É a SEDE registrada pelo catálogo;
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

/** Tudo o que tem chave cadastrável: a tela de Credenciais e a rota dela. */
export const PROVEDORES_COM_CHAVE = [...PROVEDORES, ...PROVEDORES_DE_DECISAO] as const;

/**
 * O LOGIN POR ASSINATURA — por que esta entrada fica em `PROVEDORES_COM_CHAVE`
 * embora não se pareça com uma chave.
 */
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

/**
 * O nome de gente de qualquer provedor que aparece numa execução, inclusive o
 * Jev. Devolve só o rótulo, e não a lista:
 */
export function rotuloDoProvedor(id: string): string | undefined {
  return PROVEDORES_COM_CHAVE.find((p) => p.id === id)?.rotulo;
}
