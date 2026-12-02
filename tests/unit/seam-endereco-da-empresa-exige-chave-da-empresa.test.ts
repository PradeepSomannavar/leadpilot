import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/crypto/aes_gcm", () => ({
  byteaToBuffer: () => Buffer.from(""),
  decryptKey: () => "chave-da-empresa",
}));

import { prazoLegivel, RECUSA_A_PARTIR_DE } from "@/lib/agent-engine/edge/llm/prazo-do-endereco-proprio";
import {
  LlmEnderecoExigeChaveDaEmpresaError,
  TITULO_ENDERECO_SEM_CHAVE_DA_EMPRESA,
  TITULO_ENDERECO_SEM_CHAVE_PRAZO,
  normalizarErro,
  runModelCall,
} from "@/lib/agent-engine/edge/llm/run-model-call";

const ORG = "11111111-1111-4111-8111-111111111111";
const ADDRESS_OF_COMPANY = "https://gateway.da-empresa.exemplo/v1";

interface Query {
  sql: string;
  params: unknown[];
}

function poolFalse(opts: {
  baseUrl: string | null;
  credentialId?: string | null;

  empresaTemCredencial: boolean;

  avisoFalha?: boolean;
}) {
  const queries: Query[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: "anthropic",
              default_model: "claude-padrao-da-org",
              params: {},
              enabled_models: [],
            },
          },
        ],
      };
    }
    if (sql.includes("from ai_purpose_bindings")) {
      return {
        rows: [
          {
            purpose: "stage_classifier",
            provider: "openrouter",
            credential_id: opts.credentialId ?? null,
            model_id: "acme/classificador-1",
            base_url: opts.baseUrl,
            is_enabled: true,
          },
        ],
      };
    }
    if (sql.includes("from ai_provider_credentials")) {
      return {
        rows: opts.empresaTemCredencial
          ? [{ api_key_encrypted: "x", api_key_iv: "y", api_key_tag: "z" }]
          : [],
      };
    }
    if (sql.includes("insert into agent_inbox_items")) {
      if (opts.avisoFalha) throw new Error("relation agent_inbox_items does not exist");
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("insert into llm_calls")) {
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, consultas: queries };
}


function registrySpiao() {
  const calls: Array<{ provider: string; apiKey: string; modelId: string; baseUrl: string | undefined }> = [];
  const factory = (provider: string) => (apiKey: string, modelId: string, baseUrl?: string) => {
    calls.push({ provider, apiKey, modelId, baseUrl });
    return {
      specificationVersion: "v3",
      provider,
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    } as never;
  };
  return {
    chamadas: calls,
    registry: { anthropic: factory("anthropic"), openai: factory("openai"), openrouter: factory("openrouter") },
  };
}


const cfg = {
  anthropicApiKey: "chave-anthropic-da-instalacao",
  openrouterApiKey: "chave-openrouter-da-instalacao",
  cacheTtl: "1h" as const,
};

const AFTER_DEADLINE = new Date("2026-11-01T00:00:00.000Z");
const BEFORE_DEADLINE = new Date("2026-09-20T00:00:00.000Z");

async function call(opts: Parameters<typeof poolFalse>[0] & { agora?: Date }) {
  const { pool, consultas: queries } = poolFalse(opts);
  const { registry, chamadas: calls } = registrySpiao();
  const execution = runModelCall(
    pool,
    cfg,
    { tenantId: ORG, purpose: "stage_classifier", messages: [{ role: "user", content: "oi" }] },
    { registry, agora: opts.agora ?? AFTER_DEADLINE },
  );
  return { execucao: execution, consultas: queries, chamadas: calls };
}

const noticesInCentral = (queries: Query[]) =>
  queries.filter((c) => c.sql.includes("insert into agent_inbox_items"));
const failuresGravadas = (queries: Query[]) =>
  queries.filter((c) => c.sql.includes("insert into llm_calls") && c.sql.includes("'erro'"));

describe("company address + INSTALLATION key: the key does not come out", () => {
  it("refusal before factory, with typed error", async () => {
    const { execucao: execution, chamadas: calls } = await call({ baseUrl: ADDRESS_OF_COMPANY, empresaTemCredencial: false });

    await expect(execution).rejects.toBeInstanceOf(LlmEnderecoExigeChaveDaEmpresaError);


    expect(calls).toHaveLength(0);
  });

  it("opens notice in Central with the instruction, and the body does not leak the entire URL", async () => {
    const { execucao: execution, consultas: queries } = await call({
      baseUrl: "https://usuario:segredo@gateway.da-empresa.exemplo/v1?token=abc123",
      empresaTemCredencial: false,
    });
    await execution.catch(() => undefined);

    const notices = noticesInCentral(queries);
    expect(notices).toHaveLength(1);
    const [org, titulo, body] = notices[0]!.params as [string, string, string];
    expect(org).toBe(ORG);
    expect(titulo).toBe(TITULO_ENDERECO_SEM_CHAVE_DA_EMPRESA);
    expect(notices[0]!.sql).toContain("'critical'");

    expect(notices[0]!.sql).toContain("not exists");
    expect(body).toContain("add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider.");
    expect(body).toContain("add the company's key in AI Agent › Providers, or remove the custom address to go back to the installation's default provider.");
    expect(body).toContain("gateway.da-empresa.exemplo");


    expect(body).not.toContain("segredo");
    expect(body).not.toContain("abc123");
  });

  it("records the refusal in llm_calls with its own code, for the Executions screen to explain", async () => {
    const { execucao: execution, consultas: queries } = await call({ baseUrl: ADDRESS_OF_COMPANY, empresaTemCredencial: false });
    await execution.catch(() => undefined);

    const failures = failuresGravadas(queries);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.params).toContain("endereco_exige_chave_da_empresa");
    expect(normalizarErro(new LlmEnderecoExigeChaveDaEmpresaError()).error_code).toBe(
      "endereco_exige_chave_da_empresa",
    );
  });

  it("the CHOSEN credential at the point, if revoked, also falls under the installation key — and is refused", async () => {


    const { execucao: execution, chamadas: calls } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      credentialId: "22222222-2222-4222-8222-222222222222",
      empresaTemCredencial: false,
    });

    await expect(execution).rejects.toBeInstanceOf(LlmEnderecoExigeChaveDaEmpresaError);
    expect(calls).toHaveLength(0);
  });

  it("warning that does not open DOES NOT unlock the call", async () => {
    const { execucao: execution, chamadas: calls } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      avisoFalha: true,
    });

    await expect(execution).rejects.toBeInstanceOf(LlmEnderecoExigeChaveDaEmpresaError);
    expect(calls).toHaveLength(0);
  });

  it("it is not a veto `terminal`: the queue tries again, and whoever corrects it in time has the conversation answered", () => {


    expect((new LlmEnderecoExigeChaveDaEmpresaError() as { terminal?: unknown }).terminal).toBeUndefined();
  });
});

describe("the controls — what keeps working", () => {
  it("same address with the COMPANY credential: calls normally, with the address", async () => {
    const { execucao: execution, chamadas: calls, consultas: queries } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: true,
    });

    await expect(execution).resolves.toBeDefined();
    expect(calls).toEqual([
      {
        provider: "openrouter",
        apiKey: "chave-da-empresa",
        modelId: "acme/classificador-1",
        baseUrl: ADDRESS_OF_COMPANY,
      },
    ]);
    expect(noticesInCentral(queries)).toHaveLength(0);
  });

  it("without your own address, the installation key remains valid on the default endpoint", async () => {


    const { execucao: execution, chamadas: calls, consultas: queries } = await call({ baseUrl: null, empresaTemCredencial: false });

    await expect(execution).resolves.toBeDefined();
    expect(calls).toEqual([
      {
        provider: "openrouter",
        apiKey: "chave-openrouter-da-instalacao",
        modelId: "acme/classificador-1",
        baseUrl: undefined,
      },
    ]);
    expect(noticesInCentral(queries)).toHaveLength(0);
  });
});

describe("the term step", () => {
  it("BEFORE the date: the call FOLLOWS — no one needs to act to update", async () => {
    const { execucao: execution, chamadas: calls } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      agora: BEFORE_DEADLINE,
    });

    await expect(execution).resolves.toBeDefined();


    expect(calls).toHaveLength(1);
    expect(calls[0]!.baseUrl).toBe(ADDRESS_OF_COMPANY);
  });

  it("BEFORE the date: the notice in the Center has the ABSOLUTE DATE, not 'in 30 days'", async () => {
    const { execucao: execution, consultas: queries } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      agora: BEFORE_DEADLINE,
    });
    await execution;

    const notices = noticesInCentral(queries);
    expect(notices).toHaveLength(1);
    const [, titulo, body] = notices[0]!.params as [string, string, string];

    expect(titulo).toBe(TITULO_ENDERECO_SEM_CHAVE_PRAZO);
    expect(titulo).toContain(prazoLegivel());
    expect(body).toContain(prazoLegivel());
    expect(body).toContain("The call WENT THROUGH this time, but that has a deadline:");

    expect(body, "contagem relativa envelhece na tela").not.toMatch(/em \d+ dias/);
  });

  it("BEFORE date: DO NOT write failure to llm_calls — call did not fail", async () => {
    const { execucao: execution, consultas: queries } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      agora: BEFORE_DEADLINE,
    });
    await execution;

    expect(failuresGravadas(queries)).toHaveLength(0);
  });

  it("AFTER the date: refusal, without anyone having reopened the matter", async () => {
    const { execucao: execution, chamadas: calls } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      agora: AFTER_DEADLINE,
    });

    await expect(execution).rejects.toBeInstanceOf(LlmEnderecoExigeChaveDaEmpresaError);
    expect(calls).toHaveLength(0);
  });

  it("at the exact INSTANT of the deadline it already refuses — the edge is on the safe side", async () => {
    const { execucao: execution } = await call({
      baseUrl: ADDRESS_OF_COMPANY,
      empresaTemCredencial: false,
      agora: new Date(RECUSA_A_PARTIR_DE),
    });

    await expect(execution).rejects.toBeInstanceOf(LlmEnderecoExigeChaveDaEmpresaError);
  });

  it("company WITH its own key is not touched by the deadline, on both sides of the date", async () => {
    for (const now of [BEFORE_DEADLINE, AFTER_DEADLINE]) {
      const { execucao: execution, chamadas: calls, consultas: queries } = await call({
        baseUrl: ADDRESS_OF_COMPANY,
        empresaTemCredencial: true,
        credentialId: "cred-1",
        agora: now,
      });
      await expect(execution).resolves.toBeDefined();
      expect(calls).toHaveLength(1);
      expect(noticesInCentral(queries)).toHaveLength(0);
    }
  });
});
