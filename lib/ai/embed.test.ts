import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const embedSpy = vi.fn();
const embedManySpy = vi.fn();
vi.mock("ai", () => ({
  embed: (args: unknown) => embedSpy(args),
  embedMany: (args: unknown) => embedManySpy(args),
}));

let mockKey: () => unknown;
vi.mock("@/lib/ai/embeddings/chave", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/ai/embeddings/chave")>("@/lib/ai/embeddings/chave");
  return {
    ...real,
    resolverChaveDeEmbedding: async () => mockKey(),
  };
});

import { embedText, embedTexts, SemChaveDeEmbeddingError } from "@/lib/ai/embed";

const vector = (seed: number) => Array.from({ length: 1536 }, (_, i) => (i + seed) / 1536);

beforeEach(() => {
  embedSpy.mockReset();
  embedManySpy.mockReset();
  embedManySpy.mockImplementation((args: { values: string[] }) => ({
    embeddings: args.values.map((_, i) => vector(i)),
    usage: { tokens: 7 * args.values.length },
  }));
  embedSpy.mockResolvedValue({


    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 7 },
  });
  mockKey = () => ({
    apiKey: "sk-da-organizacao",
    baseUrl: null,
    provedor: "openai",
    viaGateway: false,
    origem: "credencial_da_organizacao",
    rotulo: "Chave principal",
    avisos: [],
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("embedText", () => {
  it("WITHOUT gateway, uses explicit OpenAI provider, never a slash string", async () => {
    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as { model: unknown; headers?: unknown };

    expect(
      typeof arg.model,
      "modelo chegou como string: o gateway vai resolver e cair no plano anônimo",
    ).not.toBe("string");
    expect(arg.model).toBeTypeOf("object");

    expect(arg.headers).toBeUndefined();
  });

  it("WITH gateway, keeps the routing string and adds tenant headers", async () => {
    mockKey = () => ({
      apiKey: null,
      baseUrl: null,
      provedor: "gateway",
      viaGateway: true,
      origem: "gateway_da_instalacao",
      rotulo: null,
      avisos: [],
    });

    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as { model: unknown; headers?: Record<string, string> };
    expect(arg.model).toBe("openai/text-embedding-3-small");
    expect(arg.headers?.["X-AI-Gateway-Tenant-Id"]).toBe("org-1");
  });

  it("returns the SDK-reported token count", async () => {
    const r = await embedText("oi", { organizationId: "org-1" });
    expect(r.embedding).toHaveLength(1536);
    expect(r.promptTokens).toBe(7);
  });

  it("OpenRouter receives the full fixed embedding model id", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: [{ object: "embedding", index: 0, embedding: Array(1536).fill(0) }],
      usage: { prompt_tokens: 1, total_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    mockKey = () => ({
      apiKey: "chave-ficticia-openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      provedor: "openrouter",
      viaGateway: false,
      origem: "credencial_da_organizacao",
      rotulo: "OpenRouter",
      avisos: [],
    });

    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as {
      model: { modelId: string; doEmbed: (args: { values: string[] }) => Promise<unknown> };
    };
    expect(arg.model.modelId).toBe("openai/text-embedding-3-small");
    await arg.model.doEmbed({ values: ["oi"] });
    const [url, request] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/embeddings");
    expect(JSON.parse(String(request.body))).toMatchObject({
      model: "openai/text-embedding-3-small",
      input: ["oi"],
    });
    expect(request.headers).toMatchObject({ authorization: "Bearer chave-ficticia-openrouter" });
  });

  it("Google: explicit provider, requested 1536 dimensions and document/question pair", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({

      embedding: { values: Array(1536).fill(0) },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    mockKey = () => ({
      apiKey: "chave-ficticia-google",
      baseUrl: null,
      provedor: "google",
      viaGateway: false,
      origem: "binding_do_ponto",
      rotulo: "Google",
      avisos: [],
    });

    const r = await embedText("oi", { organizationId: "org-1", ponto: "embedding_consultar" });
    await embedText("oi", { organizationId: "org-1" });

    expect(r.model).toBe("google/gemini-embedding-001");
    const [query, indexing] = embedSpy.mock.calls.map((c) => c[0]) as Array<{
      model: {
        modelId: string;
        doEmbed: (args: { values: string[]; providerOptions?: unknown }) => Promise<unknown>;
      };
      providerOptions?: { google?: Record<string, unknown> };
    }>;
    expect(query!.providerOptions?.google).toEqual({
      outputDimensionality: 1536,
      taskType: "RETRIEVAL_QUERY",
    });
    expect(indexing!.providerOptions?.google?.taskType).toBe("RETRIEVAL_DOCUMENT");
    expect(query!.model.modelId).toBe("gemini-embedding-001");

    await query!.model.doEmbed({ values: ["oi"], providerOptions: query!.providerOptions });
    const [url, request] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("generativelanguage.googleapis.com");
    expect(url).toContain("gemini-embedding-001");
    expect(JSON.stringify(JSON.parse(String(request.body)))).toContain('"outputDimensionality":1536');
    expect(request.headers).toMatchObject({ "x-goog-api-key": "chave-ficticia-google" });
  });

  it("OpenAI does not receive Google options", async () => {
    await embedText("oi", { organizationId: "org-1", ponto: "embedding_consultar" });
    const arg = embedSpy.mock.calls[0]?.[0] as { providerOptions?: unknown };
    expect(arg.providerOptions).toBeUndefined();
  });

  it("an organization WITHOUT any key gets a typed error, not a generic failure", async () => {
    mockKey = () => null;

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toBeInstanceOf(
      SemChaveDeEmbeddingError,
    );

    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("an already resolved key is NOT resolved again: indexing 200 chunks decrypts once", async () => {
    let resolutions = 0;
    mockKey = () => {
      resolutions++;
      return {
        apiKey: "sk-x",
        baseUrl: null,
        viaGateway: false,
        origem: "credencial_da_organizacao",
        rotulo: "x",
        avisos: [],
      };
    };

    const key = {
      apiKey: "sk-x",
      baseUrl: null,
      provedor: "openai" as const,
      viaGateway: false,
      origem: "credencial_da_organizacao" as const,
      rotulo: "x",
      avisos: [],
    };
    await embedText("a", { organizationId: "org-1", chave: key });
    await embedText("b", { organizationId: "org-1", chave: key });

    expect(resolutions, "a chave passada por parâmetro foi ignorada e re-resolvida").toBe(0);
    expect(embedSpy).toHaveBeenCalledTimes(2);
  });

  it("a dimension-contract mismatch is an ERROR: silent broken recall is worse", async () => {
    embedSpy.mockResolvedValue({ embedding: [0.1, 0.2], usage: { tokens: 1 } });

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toThrow(/1536/);
  });
});

describe("embedTexts", () => {
  it("sends the whole list in one call and returns one vector per text in order", async () => {
    const r = await embedTexts(["a", "b", "c"], { organizationId: "org-1" });

    expect(embedManySpy).toHaveBeenCalledTimes(1);
    const arg = embedManySpy.mock.calls[0]?.[0] as { values: string[] };
    expect(arg.values).toEqual(["a", "b", "c"]);
    expect(r.embeddings).toHaveLength(3);
    expect(r.embeddings[0]).not.toEqual(r.embeddings[1]);
    expect(r.promptTokens).toBe(21);
  });

  it("an empty list skips the provider but checks the key and returns the model", async () => {
    const r = await embedTexts([], { organizationId: "org-1" });

    expect(embedManySpy).not.toHaveBeenCalled();
    expect(r).toEqual({
      embeddings: [],
      promptTokens: 0,
      model: "openai/text-embedding-3-small",
    });
  });

  it("an empty list with an organization WITHOUT a key still refuses", async () => {
    mockKey = () => null;

    await expect(embedTexts([], { organizationId: "org-1" })).rejects.toBeInstanceOf(
      SemChaveDeEmbeddingError,
    );
  });

  it("fewer vectors than texts is an ERROR: order would mismatch", async () => {
    embedManySpy.mockResolvedValue({ embeddings: [vector(0)], usage: { tokens: 1 } });

    await expect(embedTexts(["a", "b"], { organizationId: "org-1" })).rejects.toThrow(
      /1 vectors for 2 texts/,
    );
  });

  it("a dimension-contract mismatch is an ERROR anywhere in the batch", async () => {
    embedManySpy.mockResolvedValue({
      embeddings: [vector(0), [0.1, 0.2]],
      usage: { tokens: 2 },
    });

    await expect(embedTexts(["a", "b"], { organizationId: "org-1" })).rejects.toThrow(/1536/);
  });

  it("same provider rule as single-text path: never the slash string", async () => {
    await embedTexts(["a"], { organizationId: "org-1" });

    const arg = embedManySpy.mock.calls[0]?.[0] as { model: unknown };
    expect(typeof arg.model).not.toBe("string");
  });
});
