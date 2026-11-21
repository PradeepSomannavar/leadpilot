import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const embedSpy = vi.fn();
const embedManySpy = vi.fn();
vi.mock("ai", () => ({
  embed: (args: unknown) => embedSpy(args),
  embedMany: (args: unknown) => embedManySpy(args),
}));

let chaveMock: () => unknown;
vi.mock("@/lib/ai/embeddings/chave", async () => {
  const real =
    await vi.importActual<typeof import("@/lib/ai/embeddings/chave")>("@/lib/ai/embeddings/chave");
  return {
    ...real,
    resolverChaveDeEmbedding: async () => chaveMock(),
  };
});

import { embedText, embedTexts, SemChaveDeEmbeddingError } from "@/lib/ai/embed";

const vetor = (semente: number) => Array.from({ length: 1536 }, (_, i) => (i + semente) / 1536);

beforeEach(() => {
  embedSpy.mockReset();
  embedManySpy.mockReset();
  embedManySpy.mockImplementation((args: { values: string[] }) => ({
    embeddings: args.values.map((_, i) => vetor(i)),
    usage: { tokens: 7 * args.values.length },
  }));
  embedSpy.mockResolvedValue({
    // 1536 dimensões: `embedText` assere a dimensão a cada chamada, porque
    // divergir de modelo quebra o recall em SILÊNCIO.
    embedding: Array.from({ length: 1536 }, (_, i) => i / 1536),
    usage: { tokens: 7 },
  });
  chaveMock = () => ({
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
  it("SEM gateway, usa o provider OpenAI explícito — nunca a string com barra", async () => {
    await embedText("oi", { organizationId: "org-1" });

    const arg = embedSpy.mock.calls[0]?.[0] as { model: unknown; headers?: unknown };
    // String aqui = o gateway resolve = plano anônimo = teto. É o defeito.
    expect(
      typeof arg.model,
      "modelo chegou como string: o gateway vai resolver e cair no plano anônimo",
    ).not.toBe("string");
    expect(arg.model).toBeTypeOf("object");
    // Sem gateway não há tenant para observar: headers não fazem sentido.
    expect(arg.headers).toBeUndefined();
  });

  it("COM gateway, mantém a string (é ele quem roteia) e anexa os headers do tenant", async () => {
    chaveMock = () => ({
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

  it("devolve a contagem de tokens que o SDK reporta", async () => {
    const r = await embedText("oi", { organizationId: "org-1" });
    expect(r.embedding).toHaveLength(1536);
    expect(r.promptTokens).toBe(7);
  });

  it("OpenRouter recebe o id completo do modelo fixo de embedding", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      data: [{ object: "embedding", index: 0, embedding: Array(1536).fill(0) }],
      usage: { prompt_tokens: 1, total_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    chaveMock = () => ({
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

  it("Google: provider explícito, 1536 dimensões pedidas ao provedor e o par documento×pergunta", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      // Um valor só = `:embedContent`, cuja resposta é `{ embedding: { values } }`.
      embedding: { values: Array(1536).fill(0) },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchSpy);
    chaveMock = () => ({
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
    const [consulta, indexacao] = embedSpy.mock.calls.map((c) => c[0]) as Array<{
      model: {
        modelId: string;
        doEmbed: (args: { values: string[]; providerOptions?: unknown }) => Promise<unknown>;
      };
      providerOptions?: { google?: Record<string, unknown> };
    }>;
    expect(consulta!.providerOptions?.google).toEqual({
      outputDimensionality: 1536,
      taskType: "RETRIEVAL_QUERY",
    });
    expect(indexacao!.providerOptions?.google?.taskType).toBe("RETRIEVAL_DOCUMENT");
    expect(consulta!.model.modelId).toBe("gemini-embedding-001");

    await consulta!.model.doEmbed({ values: ["oi"], providerOptions: consulta!.providerOptions });
    const [url, request] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("generativelanguage.googleapis.com");
    expect(url).toContain("gemini-embedding-001");
    expect(JSON.stringify(JSON.parse(String(request.body)))).toContain('"outputDimensionality":1536');
    expect(request.headers).toMatchObject({ "x-goog-api-key": "chave-ficticia-google" });
  });

  it("OpenAI não recebe opção do Google", async () => {
    await embedText("oi", { organizationId: "org-1", ponto: "embedding_consultar" });
    const arg = embedSpy.mock.calls[0]?.[0] as { providerOptions?: unknown };
    expect(arg.providerOptions).toBeUndefined();
  });

  it("organização SEM chave nenhuma vira erro tipado, não uma falha genérica", async () => {
    chaveMock = () => null;

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toBeInstanceOf(
      SemChaveDeEmbeddingError,
    );
    // E não chega a chamar o SDK: falhar depois de gastar a chamada seria pior.
    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("chave já resolvida NÃO é re-resolvida — indexar 200 trechos decifra a credencial uma vez", async () => {
    let resolucoes = 0;
    chaveMock = () => {
      resolucoes++;
      return {
        apiKey: "sk-x",
        baseUrl: null,
        viaGateway: false,
        origem: "credencial_da_organizacao",
        rotulo: "x",
        avisos: [],
      };
    };

    const chave = {
      apiKey: "sk-x",
      baseUrl: null,
      provedor: "openai" as const,
      viaGateway: false,
      origem: "credencial_da_organizacao" as const,
      rotulo: "x",
      avisos: [],
    };
    await embedText("a", { organizationId: "org-1", chave });
    await embedText("b", { organizationId: "org-1", chave });

    expect(resolucoes, "a chave passada por parâmetro foi ignorada e re-resolvida").toBe(0);
    expect(embedSpy).toHaveBeenCalledTimes(2);
  });

  it("dimensão diferente do contrato é ERRO — recall quebrado em silêncio é pior", async () => {
    embedSpy.mockResolvedValue({ embedding: [0.1, 0.2], usage: { tokens: 1 } });

    await expect(embedText("oi", { organizationId: "org-1" })).rejects.toThrow(/1536/);
  });
});

describe("embedTexts", () => {
  it("manda a lista inteira numa chamada e devolve um vetor por texto, na ordem", async () => {
    const r = await embedTexts(["a", "b", "c"], { organizationId: "org-1" });

    expect(embedManySpy).toHaveBeenCalledTimes(1);
    const arg = embedManySpy.mock.calls[0]?.[0] as { values: string[] };
    expect(arg.values).toEqual(["a", "b", "c"]);
    expect(r.embeddings).toHaveLength(3);
    expect(r.embeddings[0]).not.toEqual(r.embeddings[1]);
    expect(r.promptTokens).toBe(21);
  });

  it("lista vazia não chama o provedor, mas confere a chave e devolve o modelo", async () => {
    const r = await embedTexts([], { organizationId: "org-1" });

    expect(embedManySpy).not.toHaveBeenCalled();
    expect(r).toEqual({
      embeddings: [],
      promptTokens: 0,
      model: "openai/text-embedding-3-small",
    });
  });

  it("lista vazia com organização SEM chave ainda recusa", async () => {
    chaveMock = () => null;

    await expect(embedTexts([], { organizationId: "org-1" })).rejects.toBeInstanceOf(
      SemChaveDeEmbeddingError,
    );
  });

  it("menos vetores que textos é ERRO — a ordem deixaria de casar", async () => {
    embedManySpy.mockResolvedValue({ embeddings: [vetor(0)], usage: { tokens: 1 } });

    await expect(embedTexts(["a", "b"], { organizationId: "org-1" })).rejects.toThrow(
      /1 vectors for 2 texts/,
    );
  });

  it("dimensão diferente do contrato é ERRO, em qualquer posição do lote", async () => {
    embedManySpy.mockResolvedValue({
      embeddings: [vetor(0), [0.1, 0.2]],
      usage: { tokens: 2 },
    });

    await expect(embedTexts(["a", "b"], { organizationId: "org-1" })).rejects.toThrow(/1536/);
  });

  it("a mesma régua de provedor do caminho de um texto: nunca a string com barra", async () => {
    await embedTexts(["a"], { organizationId: "org-1" });

    const arg = embedManySpy.mock.calls[0]?.[0] as { model: unknown };
    expect(typeof arg.model).not.toBe("string");
  });
});
