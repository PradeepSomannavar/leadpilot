import { beforeEach, describe, expect, it, vi } from "vitest";



const envMock = vi.hoisted(() => ({ JEV_API_BASE_URL: "" as string | undefined, OPENROUTER_BASE_URL: "" as string | undefined }));
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));


const database = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  linha: null as Record<string, unknown> | null,
  erro: null as { name: string; message: string } | null,
  chamadas: [] as Array<[string, ...unknown[]]>,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      database.chamadas.push(["from", table]);
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "not", "order", "limit"]) {
        chain[method] = (...args: unknown[]) => {
          database.chamadas.push([method, ...args]);
          return chain;
        };
      }
      chain.maybeSingle = async () =>
        table === "organizations"
          ? { data: database.settings === null ? null : { settings: database.settings }, error: null }
          : { data: database.linha, error: database.erro };
      return chain;
    },
  }),
}));

vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: (v: unknown) => v,
  decryptKey: (c: { ciphertext: unknown }) => `decifrada:${String(c.ciphertext)}`,
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined },
}));

import { decidir } from "@/lib/ai/decisao/cliente";
import { MODELO_DA_TYPESAFE, MODELO_NA_OPENROUTER, modeloDaOrigem, ORIGEM_PADRAO, provedorDaCredencial } from "@/lib/ai/decisao/origem";
import { decidirNoPonto, destinoDasTarefas } from "@/lib/ai/decisao/ponto";
import { TAREFA_DO_CLIMA } from "@/lib/ai/decisao/tarefas";
import { validateTypeSafeKey } from "@/lib/ai/provider-validators";

const ORG = "11111111-1111-4111-8111-111111111111";
const CREDENTIAL = {
  api_key_encrypted: "cifra",
  api_key_iv: "iv",
  api_key_tag: "tag",
};
const SENTIMENT_POINT = "sentiment_classify";


const ENABLED = {
  jev: {
    ligado: true,
    modo: "observacao",
    aceite: { em: "2026-09-23T12:00:00.000Z", por: "22222222-2222-4222-8222-222222222222" },
  },
};

const QUESTIONS = {
  clima: { tipo: "score", instrucao: "Qual o clima?", criterios: ["péssimo", "neutro", "ótimo"] },
} as const;

const VALID_BODY = {
  model: MODELO_DA_TYPESAFE,
  answers: {
    clima: {
      type: "score",
      score: 1.4,
      legend: { "0": "péssimo", "1": "neutro", "2": "ótimo" },
      probabilities: { "0": 0.1, "1": 0.4, "2": 0.5 },
      confidence: 0.82,
    },
  },
  usage: { input_tokens: 412, output_tokens: 0 },
};


function httpResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface Request {
  url: string;
  corpo: { model?: string };
}


function capturingFetch(requests: Request[], response: Response = httpResponse(200, VALID_BODY)) {
  return vi.fn(async (input: string | URL | RequestInfo, init?: RequestInit) => {
    requests.push({ url: String(input), corpo: JSON.parse(String(init?.body ?? "{}")) as { model?: string } });
    return response;
  });
}

beforeEach(() => {
  envMock.JEV_API_BASE_URL = "";
  envMock.OPENROUTER_BASE_URL = "";
  database.settings = ENABLED;
  database.linha = null;
  database.erro = null;
  database.chamadas.length = 0;
});

describe("vocabulary of both origins", () => {
  it("each origin has its own model name; OpenRouter uses the prefixed name", () => {
    expect(modeloDaOrigem("typesafe")).toBe(MODELO_DA_TYPESAFE);
    expect(modeloDaOrigem("openrouter")).toBe(MODELO_NA_OPENROUTER);
    // O nome da TypeSafe NÃO pode vazar para a OpenRouter: é o 400 medido.
    expect(MODELO_NA_OPENROUTER).not.toBe(MODELO_DA_TYPESAFE);
    expect(MODELO_NA_OPENROUTER.startsWith("typesafe/")).toBe(true);
  });

  it("each origin consumes its provider credential; OpenRouter reuses the conversation credential", () => {
    expect(provedorDaCredencial("typesafe")).toBe("typesafe");
    expect(provedorDaCredencial("openrouter")).toBe("openrouter");

    expect(ORIGEM_PADRAO).toBe("typesafe");
  });
});

describe("deciding — URL and model name come from the ORIGIN", () => {
  it("TypeSafe origin (default): TypeSafe base and pinned name", async () => {
    const requests: Request[] = [];
    const r = await decidir(
      { chave: "tsk_x", estado: "cliente: adorei!", perguntas: QUESTIONS },
      { fetchImpl: capturingFetch(requests) },
    );
    expect(r.ok).toBe(true);
    expect(requests[0]!.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(requests[0]!.corpo.model).toBe("jev-1.13.0");
  });

  it("OpenRouter origin: OpenRouter base and PREFIXED name (preventing the recurring 400)", async () => {
    const requests: Request[] = [];
    const r = await decidir(
      { chave: "sk-or-x", estado: "cliente: adorei!", perguntas: QUESTIONS, origem: "openrouter" },
      { fetchImpl: capturingFetch(requests) },
    );
    expect(r.ok).toBe(true);
    expect(requests[0]!.url).toBe("https://openrouter.ai/api/v1/systemone");
    expect(requests[0]!.corpo.model).toBe("typesafe/jev-1.13");

    expect(requests[0]!.corpo.model).not.toBe("jev-1.13.0");
  });
});

describe("the conversation key goes where the conversation goes", () => {
  it("with OPENROUTER_BASE_URL set to a custom gateway, Jev through OpenRouter uses THAT host", async () => {
    envMock.OPENROUTER_BASE_URL = "https://gateway.interno.exemplo/v1";
    try {
      const requests: Request[] = [];
      await decidir(
        { chave: "sk-gw-x", estado: "cliente: adorei!", perguntas: QUESTIONS, origem: "openrouter" },
        { fetchImpl: capturingFetch(requests) },
      );
      expect(requests[0]!.url).toBe("https://gateway.interno.exemplo/v1/systemone");

      const fromTypesafe: Request[] = [];
      await decidir(
        { chave: "tsk_x", estado: "cliente: adorei!", perguntas: QUESTIONS },
        { fetchImpl: capturingFetch(fromTypesafe) },
      );
      expect(fromTypesafe[0]!.url).toBe("https://api.typesafe.ai/v1/systemone");
    } finally {
      envMock.OPENROUTER_BASE_URL = "";
    }
  });
});

describe("destinoDasTarefas — reads the credential of the chosen ORIGIN", () => {
  it("OpenRouter origin: reads the conversation openrouter credential and returns the origin", async () => {
    database.settings = { jev: { ...ENABLED.jev, origem: "openrouter" } };
    database.linha = CREDENTIAL;
    const destination = await destinoDasTarefas(ORG, []);

    expect(destination).toBeNull();

    const sentimentDestination = await destinoDasTarefas(ORG, [TAREFA_DO_CLIMA]);
    expect(sentimentDestination).not.toBeNull();
    expect(sentimentDestination!.chave).toBe("decifrada:cifra");
    expect(sentimentDestination!.origem).toBe("openrouter");
    expect(database.chamadas).toContainEqual(["eq", "provider", "openrouter"]);
    expect(database.chamadas).not.toContainEqual(["eq", "provider", "typesafe"]);
  });

  it("TypeSafe origin (default): still reads the typesafe credential as before", async () => {
    database.linha = CREDENTIAL;
    const destination = await destinoDasTarefas(ORG, [TAREFA_DO_CLIMA]);
    expect(destination!.origem).toBe("typesafe");
    expect(database.chamadas).toContainEqual(["eq", "provider", "typesafe"]);
    expect(database.chamadas).not.toContainEqual(["eq", "provider", "openrouter"]);
  });

  it("unit end-to-end: the read origin directs the call to OpenRouter with the prefixed name", async () => {
    database.settings = { jev: { ...ENABLED.jev, origem: "openrouter" } };
    database.linha = CREDENTIAL;
    const requests: Request[] = [];
    const r = await decidirNoPonto(
      { ponto: SENTIMENT_POINT, organizationId: ORG, estado: "cliente: adorei!", perguntas: QUESTIONS },
      { fetchImpl: capturingFetch(requests) },
    );
    expect(r.ok).toBe(true);
    expect(requests[0]!.url).toBe("https://openrouter.ai/api/v1/systemone");
    expect(requests[0]!.corpo.model).toBe("typesafe/jev-1.13");
  });
});

describe("validateTypeSafeKey — proves the key on each origin CORRECT path", () => {
  const calls: string[] = [];

  function fetchByUrl(responses: Record<string, number>) {
    return vi.fn(async (url: string) => {
      calls.push(url);
      const key = Object.keys(responses).find((k) => url.endsWith(k));
      return {
        ok: (responses[key ?? ""] ?? 404) < 400,
        status: responses[key ?? ""] ?? 404,
        json: async () => ({ models: [{ name: MODELO_DA_TYPESAFE }] }),
      } as unknown as Response;
    });
  }

  beforeEach(() => {
    calls.length = 0;
  });

  it("TypeSafe origin: proves at /v1/models on the TypeSafe base", async () => {
    const fetchImpl = fetchByUrl({ "/v1/models": 200 });
    vi.stubGlobal("fetch", fetchImpl);
    const r = await validateTypeSafeKey("tsk_x");
    expect(r.ok).toBe(true);
    expect(calls).toEqual(["https://api.typesafe.ai/v1/models"]);
    vi.unstubAllGlobals();
  });

  it("OpenRouter origin: proves at /v1/key because its public catalog proves nothing", async () => {
    const fetchImpl = fetchByUrl({ "/v1/key": 200 });
    vi.stubGlobal("fetch", fetchImpl);
    const r = await validateTypeSafeKey("sk-or-x", "openrouter");
    expect(r.ok).toBe(true);
    expect(calls).toEqual(["https://openrouter.ai/api/v1/key"]);
    vi.unstubAllGlobals();
  });

  it("decisive case: public catalog 200 + rejected key — rejection wins", async () => {


    const fetchImpl = fetchByUrl({ "/v1/key": 401, "/v1/models": 200 });
    vi.stubGlobal("fetch", fetchImpl);
    const r = await validateTypeSafeKey("chave_de_qualquer_um", "openrouter");
    expect(r).toEqual({ ok: false, error: "auth_failed_401" });
    expect(calls).not.toContain("https://openrouter.ai/api/v1/models");
    vi.unstubAllGlobals();
  });

  it("both origins reject an invalid key with the SAME code and neither returns ok", async () => {
    vi.stubGlobal("fetch", fetchByUrl({ "/v1/models": 401, "/v1/key": 401 }));
    expect(await validateTypeSafeKey("ruim")).toEqual({ ok: false, error: "auth_failed_401" });
    expect(await validateTypeSafeKey("ruim", "openrouter")).toEqual({ ok: false, error: "auth_failed_401" });
    vi.unstubAllGlobals();
  });
});
