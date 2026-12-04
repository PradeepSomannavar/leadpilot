import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bindings: [] as Array<Record<string, unknown>>,
  credentials: [] as Array<Record<string, unknown>>,
  organizations: [] as Array<Record<string, unknown>>,
  versions: [] as Array<Record<string, unknown>>,

  falhas: new Set<string>(),
  env: {
    AI_GATEWAY_API_KEY: "",
    AI_GATEWAY_BASE_URL: "",
    OPENAI_API_KEY: "",
    OPENROUTER_API_KEY: "",
    OPENROUTER_BASE_URL: "",
  },
}));

vi.mock("@/lib/env", () => ({ env: state.env }));
vi.mock("@/lib/ai/gateway", () => ({ OPENROUTER_BASE_URL: "https://openrouter.ai/api/v1" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
vi.mock("ai", () => ({
  embed: async () => ({ embedding: Array.from({ length: 1536 }, () => 0.01), usage: { tokens: 1 } }),
}));
vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: (v: unknown) => v,
  decryptKey: ({ ciphertext }: { ciphertext: unknown }) => ciphertext,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const rows =
        {
          ai_purpose_bindings: state.bindings,
          organizations: state.organizations,
          ai_knowledge_versions: state.versions,
        }[table] ?? state.credentials;
      const filters: Array<(row: Record<string, unknown>) => boolean> = [];
      const findings = () => rows.filter((row) => filters.every((f) => f(row)));
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push((row: Record<string, unknown>) => row[column] === value);
          return query;
        },
        not: (column: string, _operator: string, value: unknown) => {
          filters.push((row: Record<string, unknown>) => row[column] !== value);
          return query;
        },
        order: () => query,
        limit: () => query,
        then: (ok: (v: { data: unknown; error: unknown }) => void) =>
          ok(state.falhas.has(table) ? { data: null, error: { message: "falha" } } : { data: findings(), error: null }),
        maybeSingle: async () =>
          state.falhas.has(table)
            ? { data: null, error: { message: "connection reset" } }
            : { data: findings()[0] ?? null, error: null },
      };
      return query;
    },
  }),
}));

import { embedText } from "@/lib/ai/embed";
import {
  FamiliaDaBaseIlegivelError,
  modeloDeEmbedding,
  resolverChaveDeEmbedding,
  temChaveDeEmbedding,
} from "@/lib/ai/embeddings/chave";
import { buscarConhecimento } from "@/lib/ai/knowledge/busca";

function credential(overrides: Record<string, unknown>) {
  return {
    id: "cred-1",
    organization_id: "org-1",
    provider: "openrouter",
    label: "Chave de conhecimento",
    api_key_encrypted: "chave-ficticia-openrouter",
    api_key_iv: "iv",
    api_key_tag: "tag",
    is_active: true,
    validated_at: "2026-09-28T00:00:00Z",
    created_at: "2026-09-28T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  state.bindings = [];
  state.credentials = [];
  state.organizations = [];
  state.versions = [];
  state.falhas = new Set();
  state.env.AI_GATEWAY_API_KEY = "";
  state.env.OPENAI_API_KEY = "";
  state.env.OPENROUTER_API_KEY = "";
});

describe("resolverChaveDeEmbedding", () => {
  it("a validated OpenRouter credential serves indexing and queries for its own organization", async () => {
    state.credentials = [
      credential({ organization_id: "outra-org", api_key_encrypted: "chave-alheia" }),
      credential({}),
    ];

    const index = await resolverChaveDeEmbedding("org-1", "embedding_indexar");
    const query = await resolverChaveDeEmbedding("org-1", "embedding_consultar");

    for (const key of [index, query]) {
      expect(key).toMatchObject({
        apiKey: "chave-ficticia-openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        provedor: "openrouter",
        origem: "credencial_da_organizacao",
      });
    }
    expect(await resolverChaveDeEmbedding("outra-org")).toMatchObject({ apiKey: "chave-alheia" });
  });

  it("preserves existing OpenAI credential precedence", async () => {
    state.credentials = [
      credential({}),
      credential({ id: "cred-openai", provider: "openai", api_key_encrypted: "chave-ficticia-openai" }),
    ];

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      apiKey: "chave-ficticia-openai",
      baseUrl: null,
      provedor: "openai",
    });
  });

  it("does not use inactive or unvalidated OpenRouter credentials", async () => {
    state.credentials = [
      credential({ is_active: false }),
      credential({ id: "cred-2", validated_at: null }),
    ];

    expect(await resolverChaveDeEmbedding("org-1")).toBeNull();
  });

  it("accepts the installation OpenRouter key without organization credentials", async () => {
    state.env.OPENROUTER_API_KEY = "chave-ficticia-instalacao";

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      apiKey: "chave-ficticia-instalacao",
      baseUrl: "https://openrouter.ai/api/v1",
      provedor: "openrouter",
      origem: "chave_da_instalacao",
    });
  });

  it("installation OPENAI_API_KEY overrides organization OpenRouter credentials", async () => {
    state.env.OPENAI_API_KEY = "chave-ficticia-env-openai";
    state.credentials = [credential({})];

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      apiKey: "chave-ficticia-env-openai",
      provedor: "openai",
      origem: "chave_da_instalacao",
    });
  });

  it("the installation gateway overrides organization OpenRouter credentials", async () => {
    state.env.AI_GATEWAY_API_KEY = "gateway-ficticio";
    state.credentials = [credential({})];

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      provedor: "gateway",
      origem: "gateway_da_instalacao",
    });
  });

  it("organization OpenRouter credentials override installation OPENROUTER_API_KEY", async () => {
    state.env.OPENROUTER_API_KEY = "chave-ficticia-instalacao";
    state.credentials = [credential({})];

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      apiKey: "chave-ficticia-openrouter",
      origem: "credencial_da_organizacao",
    });
  });

  it("explicit OpenRouter binding uses its own credential and keeps the fixed model", async () => {
    state.bindings = [
      {
        organization_id: "org-1",
        purpose: "embedding_indexar",
        is_enabled: true,
        credential_id: "cred-1",
        model_id: "openai/text-embedding-3-small",
        base_url: null,
      },
    ];
    state.credentials = [credential({})];

    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      provedor: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
      origem: "binding_do_ponto",
    });
  });


  it("explicit Google credential binding: google provider, no base_url", async () => {
    state.bindings = [
      {
        organization_id: "org-1",
        purpose: "embedding_consultar",
        is_enabled: true,
        credential_id: "cred-google",
        model_id: "google/gemini-embedding-001",
        base_url: null,
      },
    ];
    state.env.OPENAI_API_KEY = "chave-ficticia-env-openai";
    state.credentials = [
      credential({ id: "cred-google", provider: "google", api_key_encrypted: "chave-ficticia-google" }),
    ];

    const key = await resolverChaveDeEmbedding("org-1", "embedding_consultar");
    expect(key).toMatchObject({
      apiKey: "chave-ficticia-google",
      provedor: "google",
      baseUrl: null,
      origem: "binding_do_ponto",
      avisos: [],
    });
    expect(modeloDeEmbedding(key!.provedor)).toBe("google/gemini-embedding-001");


    expect(
      await resolverChaveDeEmbedding("org-1", "embedding_consultar", { familia: "openai" }),
    ).toMatchObject({ provedor: "openai", origem: "chave_da_instalacao" });
  });

  it("an unselected Google credential applies only without ANY OpenAI path", async () => {
    state.credentials = [
      credential({ id: "cred-google", provider: "google", api_key_encrypted: "chave-ficticia-google" }),
    ];
    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({
      provedor: "google",
      origem: "credencial_da_organizacao",
    });


    state.credentials.push(credential({}));
    expect(await resolverChaveDeEmbedding("org-1")).toMatchObject({ provedor: "openrouter" });
  });
});

describe("the knowledge-base family does not change when a credential appears or disappears", () => {
  const google = () =>
    credential({ id: "cred-google", provider: "google", api_key_encrypted: "chave-ficticia-google" });
  const openai = () =>
    credential({
      id: "cred-openai",
      provider: "openai",
      api_key_encrypted: "chave-ficticia-openai",
      created_at: "2026-09-28T10:00:00Z",
    });


  function indexed(model: string) {
    state.versions = [
      {
        organization_id: "org-1",
        is_active: true,
        embedding_model: model,
        activated_at: "2026-09-28T09:00:00Z",
      },
    ];
  }


  function databaseWithOneChunk(chunkModel: string) {
    return {
      rpc: async (_fn: string, args: { p_embedding_model: string }) => ({
        data:
          args.p_embedding_model === chunkModel
            ? [
                {
                  chunk_id: "chunk-1",
                  knowledge_source_id: "fonte-1",
                  source_name: "Tabela de preços",
                  content: "A consulta custa R$ 200.",
                  similarity: 0.9,
                },
              ]
            : [],
        error: null,
      }),
    };
  }

  it("indexed with Google, added OpenAI later: search still finds the material", async () => {
    state.credentials = [google()];
    const indexingKey = await resolverChaveDeEmbedding("org-1", "embedding_indexar");
    expect(indexingKey).toMatchObject({ provedor: "google" });
    const indexModel = modeloDeEmbedding(indexingKey!.provedor);
    indexed(indexModel);

    state.credentials.push(openai());

    const result = await buscarConhecimento(databaseWithOneChunk(indexModel) as never, {
      organizationId: "org-1",
      knowledgeSourceIds: ["fonte-1"],
      pergunta: "quanto custa a consulta?",
      topK: 5,
      limiar: 0.4,
    });
    expect(result.trechos.map((t) => t.chunk_id)).toEqual(["chunk-1"]);


    expect(await resolverChaveDeEmbedding("org-1", "embedding_indexar")).toMatchObject({
      provedor: "google",
    });
  });

  it("stored choice overrides the index and fallback chain", async () => {
    state.credentials = [google(), openai()];
    indexed(modeloDeEmbedding("openai"));
    state.organizations = [{ id: "org-1", settings: { base_de_conhecimento: { familia: "google" } } }];

    for (const point of ["embedding_indexar", "embedding_consultar"] as const) {
      expect(await resolverChaveDeEmbedding("org-1", point)).toMatchObject({ provedor: "google" });
    }
    const { model } = await embedText("oi", { organizationId: "org-1", ponto: "embedding_consultar" });
    expect(model).toBe("google/gemini-embedding-001");
  });

  it("the family key disappeared: no key, never a silent family switch", async () => {
    state.credentials = [openai()];
    state.env.OPENAI_API_KEY = "chave-ficticia-env-openai";
    state.organizations = [{ id: "org-1", settings: { base_de_conhecimento: { familia: "google" } } }];

    expect(await resolverChaveDeEmbedding("org-1", "embedding_consultar")).toBeNull();


    expect(
      await resolverChaveDeEmbedding("org-1", "embedding_indexar", { familia: "openai" }),
    ).toMatchObject({ provedor: "openai" });
  });

  it("indexed with OpenAI and removed its key: a registered Google key does not take over", async () => {
    state.credentials = [google()];
    indexed(modeloDeEmbedding("openai"));

    expect(await resolverChaveDeEmbedding("org-1", "embedding_indexar")).toBeNull();
  });

  it("a panel binding to another-family key is ignored with a warning", async () => {
    state.credentials = [google(), openai()];
    state.bindings = [
      {
        organization_id: "org-1",
        purpose: "embedding_indexar",
        is_enabled: true,
        credential_id: "cred-google",
        model_id: "google/gemini-embedding-001",
        base_url: null,
      },
    ];
    indexed(modeloDeEmbedding("openai"));

    const key = await resolverChaveDeEmbedding("org-1", "embedding_indexar");
    expect(key).toMatchObject({ provedor: "openai", origem: "credencial_da_organizacao" });
    expect(key!.avisos).toHaveLength(1);
  });

  it("failed organizations read: no key sent, including another-family keys", async () => {

    state.credentials = [google(), openai()];
    state.organizations = [{ id: "org-1", settings: { base_de_conhecimento: { familia: "google" } } }];
    state.falhas.add("organizations");

    for (const point of ["embedding_indexar", "embedding_consultar"] as const) {
      await expect(resolverChaveDeEmbedding("org-1", point)).rejects.toBeInstanceOf(
        FamiliaDaBaseIlegivelError,
      );
    }
    await expect(
      embedText("oi", { organizationId: "org-1", ponto: "embedding_consultar" }),
    ).rejects.toBeInstanceOf(FamiliaDaBaseIlegivelError);
  });

  it("failed ai_knowledge_versions read: no key sent, including another-family keys", async () => {
    state.credentials = [google(), openai()];
    indexed(modeloDeEmbedding("google"));
    state.falhas.add("ai_knowledge_versions");

    await expect(resolverChaveDeEmbedding("org-1", "embedding_indexar")).rejects.toBeInstanceOf(
      FamiliaDaBaseIlegivelError,
    );

    state.falhas.clear();
    expect(await resolverChaveDeEmbedding("org-1", "embedding_indexar")).toMatchObject({
      provedor: "google",
    });
  });

  it("informative registration response does not break when the family could not be read", async () => {
    state.credentials = [google()];
    state.falhas.add("organizations");

    expect(await temChaveDeEmbedding("org-1")).toBe(true);
  });
});
