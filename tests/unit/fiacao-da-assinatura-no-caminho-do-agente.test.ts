import { beforeEach, describe, expect, it, vi } from "vitest";



vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import { lerLoginCodexRenovandoSeProxima } from "@/lib/ai/credenciais/login-codex";
import {
  IDS_DE_PROVEDOR,
  PROVEDORES,
  PROVEDOR_POR_ASSINATURA,
  ehProvedorSuportado,
} from "@/lib/ai/pontos/provedores";
import type { TokensDoCodex } from "@/lib/ai/pontos/pkce-da-assinatura";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import { buildModel } from "@/lib/ai/runtime/agent";
import { audit } from "@/lib/audit";
import {
  LlmNotConfiguredError,
  resolveOrgLlmConfig,
  temChaveDeReserva,
} from "@/lib/agent-engine/edge/llm/credentials";
import {
  createDefaultRegistry,
  createFakeRegistry,
} from "@/lib/agent-engine/edge/llm/providers";
import { runModelCall } from "@/lib/agent-engine/edge/llm/run-model-call";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";

import { FakeSupabase } from "./helpers/fake-ai-credentials";

const state = vi.hoisted(() => ({ fake: null as unknown, modulo: true }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CRED = "22222222-2222-4222-8222-222222222222";

const KEY_SENTINELA = "sk-reserva-sentinel-3a2b";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => state.fake,
  isServiceRoleConfigured: () => true,
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/instalacao/modulos", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  moduloLigado: vi.fn(async () => state.modulo),
}));
vi.mock("@/lib/ai/pontos/pkce-da-assinatura", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    renovarPorRefreshToken: vi.fn(async () => ({
      access_token: "at-rotacionado",
      refresh_token: "rt-rotacionado",
      expires_at: Date.now() + 30 * 24 * 60 * 60 * 1000,
    })),
  };
});

const tokens: TokensDoCodex = {
  access_token: "at-1234567890",
  refresh_token: "rt-9876543210",
  client_id: "siwc-client-test",
  scopes: ["chatgpt.tokens.use.direct"],
  expires_at: null,
};

function rowLogin(expiresIn: number | null = null) {
  const c = encryptKey(JSON.stringify({ ...tokens, expires_at: expiresIn }));
  return {
    id: CRED,
    organization_id: ORG,
    provider: PROVEDOR_POR_ASSINATURA,
    is_active: true,
    validated_at: new Date().toISOString(),
    api_key_encrypted: bufToBytea(c.ciphertext),
    api_key_iv: bufToBytea(c.iv),
    api_key_tag: bufToBytea(c.tag),
    updated_at: new Date(Date.now() - 60_000).toISOString(),
  };
}


function rowOfReserve() {
  const c = encryptKey(KEY_SENTINELA);
  return {
    id: "44444444-4444-4444-8444-444444444444",
    organization_id: ORG,
    provider: "openai",
    is_active: true,
    validated_at: new Date().toISOString(),
    api_key_encrypted: bufToBytea(c.ciphertext),
    api_key_iv: bufToBytea(c.iv),
    api_key_tag: bufToBytea(c.tag),
  };
}

function poolOfOrg(opts: { credenciais?: unknown[]; provider?: string } = {}) {
  const sqls: string[] = [];
  const query = vi.fn(async (sql: string) => {
    sqls.push(sql);
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {
            llm: {
              provider: opts.provider ?? "anthropic",
              default_model: null,
              params: {},
              enabled_models: [],
            },
            teto: null,
            modo: null,
            efetivo_em: null,
            limiar_pct: null,
          },
        ],
      };
    }
    if (sql.includes("ai_provider_credentials")) return { rows: opts.credenciais ?? [] };
    if (sql.includes("from ai_purpose_bindings")) return { rows: [] };
    return { rows: [] };
  });
  return { pool: { query } as never, sqls };
}


function poolSeam(provider: string) {
  const inserts: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("settings->'llm'")) {
      return {
        rows: [
          {

            llm: { provider, default_model: provider === "anthropic" ? "claude-teste" : "gpt-5-teste", params: {}, enabled_models: [] },
            teto: null,
            modo: null,
            efetivo_em: null,
            limiar_pct: null,
          },
        ],
      };
    }
    if (sql.includes("insert into llm_calls")) {
      inserts.push({ sql, params });
      return { rows: [{ id: "call-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as never, inserts };
}

const fabricasOk = createFakeRegistry(undefined, { text: "ok da reserva" });
const recordOk = fabricasOk.anthropic;

const recordThatFailure = (error: unknown) => (api_Key: string,
  model_Id: string,
) =>
  ({
    specificationVersion: "v3",
    provider: PROVEDOR_POR_ASSINATURA,
    modelId: "gpt-5",
    doGenerate: async () => {
      throw error;
    },
    doStream: async () => {
      throw error;
    },
  }) as never;

beforeEach(() => {
  state.modulo = true;
  state.fake = new FakeSupabase();
  vi.mocked(audit).mockClear();
});

describe("1. the screen offers and the runtime executes the SAME id", () => {
  it("the subscription provider is in the list, with phrase and link in https", () => {
    expect(ehProvedorSuportado(PROVEDOR_POR_ASSINATURA)).toBe(true);
    expect(IDS_DE_PROVEDOR as readonly string[]).toContain(PROVEDOR_POR_ASSINATURA);
    const entry = PROVEDORES.find((p) => p.id === PROVEDOR_POR_ASSINATURA)!;
    expect(entry.quandoUsar.length).toBeGreaterThan(20);
    expect(entry.ondePegarAChave.startsWith("https://")).toBe(true);
  });

  it("the production registry has its factory", () => {
    const record = createDefaultRegistry();
    expect(record[PROVEDOR_POR_ASSINATURA], "tela oferece, runtime não executa").toBeDefined();
  });

  it("buildModel builds the test model without unsupported_provider", () => {
    expect(() => buildModel(PROVEDOR_POR_ASSINATURA, "token-de-teste", "gpt-5")).not.toThrow();
    expect(buildModel(PROVEDOR_POR_ASSINATURA, "token-de-teste", "gpt-5")).toBeTruthy();
  });

  it("do not paste KEY in this provider: the validator names the login path", async () => {
    const r = await validateProviderKey(PROVEDOR_POR_ASSINATURA, KEY_SENTINELA);
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toContain("login");
    expect(r.ok === false && r.error).not.toContain("unknown_provider");
  });
});

describe("2. resolveOrgLlmConfig: subscription → reservation → old error", () => {
  const cfg = { cacheTtl: "1h" } as never;
  const cfgWithReserve = { cacheTtl: "1h", ["openai" + "ApiKey"]: KEY_SENTINELA } as never;

  it("with the usable signature, the call goes out through the signature — without touching the key query", async () => {
    (state.fake as FakeSupabase).linha = rowLogin();
    const { pool, sqls } = poolOfOrg({ provider: PROVEDOR_POR_ASSINATURA });

    const config = await resolveOrgLlmConfig(pool, cfg, ORG);

    expect(config.provider).toBe(PROVEDOR_POR_ASSINATURA);
    expect(config.apiKey).toBe(tokens.access_token);
    expect(config.origemDaChave).toBe("credencial_da_organizacao");
    expect(
      sqls.filter((s) => s.includes("ai_provider_credentials")),
      "a assinatura não é lida pela query de chave genérica",
    ).toHaveLength(0);
  });

  it("no usable line, COMPANY openai key takes over (the reserve)", async () => {
    state.fake = new FakeSupabase();
    const { pool, sqls } = poolOfOrg({
      provider: PROVEDOR_POR_ASSINATURA,
      credenciais: [rowOfReserve()],
    });

    const config = await resolveOrgLlmConfig(pool, cfg, ORG);

    expect(config.provider).toBe("openai");
    expect(config.apiKey).toBe(KEY_SENTINELA);
    expect(config.origemDaChave).toBe("credencial_da_organizacao");
    expect(sqls.filter((s) => s.includes("ai_provider_credentials")).length).toBeGreaterThan(0);
  });

  it("without either, ends in the OLD ERROR (no new error is invented)", async () => {
    state.fake = new FakeSupabase();
    const { pool } = poolOfOrg({ provider: PROVEDOR_POR_ASSINATURA, credenciais: [] });

    await expect(resolveOrgLlmConfig(pool, cfg, ORG)).rejects.toBeInstanceOf(LlmNotConfiguredError);
  });

  it("temChaveDeReserva is the policy question: true with key, false without", async () => {
    const withKey = poolOfOrg({ credenciais: [rowOfReserve()] });
    const withoutKey = poolOfOrg({ credenciais: [] });
    expect(await temChaveDeReserva(withKey.pool, cfg, ORG)).toBe(true);
    expect(await temChaveDeReserva(withoutKey.pool, cfg, ORG)).toBe(false);


    expect(await temChaveDeReserva(withoutKey.pool, cfgWithReserve, ORG)).toBe(true);
  });
});

describe("3. Automatic renewal of the agent path", () => {
  it("goes through renewComTravaDeBanco and the audit receives userId: null", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowLogin(Date.now() + 2 * 24 * 60 * 60 * 1000);

    const r = await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });

    expect(r?.access_token, "a renovação não aconteceu — quem chama ficaria com token vencido").toBe(
      "at-rotacionado",
    );
    expect(
      vi.mocked(audit).mock.calls.map(([event]) => event.actorUserId),
      "quem nunca pediu nada não pode aparecer na auditoria como quem pediu",
    ).toEqual([null]);
  });

  it("outside the window, DON’T EVEN TRY to renew — exchanging a good token for nothing is a cost", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowLogin(Date.now() + 30 * 24 * 60 * 60 * 1000);

    const r = await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });

    expect(r?.access_token).toBe(tokens.access_token);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });
});

describe("4. the drop in runModelCall: the reserve responds and the log tells who", () => {
  const cfgWithReserve = { cacheTtl: "1h", ["openai" + "ApiKey"]: KEY_SENTINELA } as never;
  const cfgWithoutReserve = { cacheTtl: "1h" } as never;


  const cfgNative = { cacheTtl: "1h", ["anthropic" + "ApiKey"]: KEY_SENTINELA } as never;
  const errorOfLimit = () => Object.assign(new Error("429 rate limit"), { statusCode: 429 });

  it("the subscription fails (429) and the call is REDONE in the reservation", async () => {
    state.fake = new FakeSupabase();
    const { pool, inserts } = poolSeam(PROVEDOR_POR_ASSINATURA);
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfLimit()),
      openai: recordOk,
      anthropic: recordOk,
      fake: recordOk,
    } as never;

    const r = await runModelCall(
      pool,
      cfgWithReserve,
      { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
      { registry: record },
    );

    expect(r.provider, "a chamada não caiu na reserva").toBe("openai");
    const ok = inserts.find((i) => i.sql.includes("'ok'"));
    expect(ok, "sem linha de sucesso o log mentiria sobre quem respondeu").toBeDefined();
    expect(ok!.params).toContain("openai");
    expect(inserts.find((i) => i.sql.includes("'erro'"))).toBeUndefined();
  });

  it("without reservation, the ORIGINAL error goes up — same as always, no new error", async () => {
    (state.fake as FakeSupabase).linha = rowLogin();
    const { pool, inserts } = poolSeam(PROVEDOR_POR_ASSINATURA);
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfLimit()),
      openai: recordOk,
      anthropic: recordOk,
      fake: recordOk,
    } as never;

    let launched: unknown = null;
    try {
      await runModelCall(
        pool,
        cfgWithoutReserve,
        { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
        { registry: record },
      );
    } catch (e) {
      launched = e;
    }

    expect(launched).toBeInstanceOf(Error);
    expect((launched as Error).message).toContain("429");
    expect(inserts.find((i) => i.sql.includes("'erro'")), "a falha continua gravada").toBeDefined();
  });

  it("subscription fails with 400 quota exceeded and call falls into reserve (#3371)", async () => {
    (state.fake as FakeSupabase).linha = rowLogin();
    const { pool } = poolSeam(PROVEDOR_POR_ASSINATURA);
    const errorOfQuota = () =>
      Object.assign(new Error("The ChatGPT user has reached their Subscription Sharing usage limit"), {
        statusCode: 400,
      });
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfQuota()),
      openai: recordOk,
      anthropic: recordOk,
      fake: recordOk,
    } as never;

    const r = await runModelCall(
      pool,
      cfgWithReserve,
      { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
      { registry: record },
    );

    expect(r.provider, "o 400 de cota estourada não caiu na reserva — o turno ficaria calado").toBe(
      "openai",
    );
  });

  it("provider WITHOUT reservation continues to fail as always (the brake is per provider)", async () => {
    const { pool, inserts } = poolSeam("anthropic");
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfLimit()),
      openai: recordOk,
      anthropic: recordThatFailure(errorOfLimit()),
      fake: recordOk,
    } as never;

    let launched: unknown = null;
    try {
      await runModelCall(
        pool,
        cfgNative,
        { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
        { registry: record },
      );
    } catch (e) {
      launched = e;
    }

    expect(launched).toBeInstanceOf(Error);
    expect(inserts.find((i) => i.sql.includes("'erro'"))).toBeDefined();
  });
});

describe("5. Drop keeps the ORIGINAL signature error next to the booking error", () => {
  const cfgWithReserve = { cacheTtl: "1h", ["openai" + "ApiKey"]: KEY_SENTINELA } as never;
  const cfgWithoutReserve = { cacheTtl: "1h" } as never;
  const MESSAGE_OF_SIGNATURE = "assinatura recusou o turno: login expirado";
  const MESSAGE_OF_RESERVE = "Incorrect API key provided";

  const SECRET_OF_SIGNATURE = "sk-assinatura401nuncavaza";
  const SECRET_OF_RESERVE = "sk-reserva401nuncavaza";

  const errorOfSignature = () =>
    Object.assign(new Error(`${MESSAGE_OF_SIGNATURE} (Bearer ${SECRET_OF_SIGNATURE})`), {
      statusCode: 401,
    });
  const errorOfReserve = () =>
    Object.assign(new Error(`${MESSAGE_OF_RESERVE}: ${SECRET_OF_RESERVE}`), { statusCode: 401 });


  const logThatEscuta = () => {
    const rows: Array<{ nivel: string; mensagem: string; campos: Record<string, unknown> }> = [];
    const notes =
      (level: string) =>
      (message: string, fields?: Record<string, unknown>) =>
        rows.push({ nivel: level, mensagem: message, campos: fields ?? {} });
    return { log: { info: notes("info"), warn: notes("warn"), error: notes("error") } as never, linhas: rows };
  };

  it("401 on subscription + reservation refusing: llm_calls line counts both failures", async () => {
    (state.fake as FakeSupabase).linha = rowLogin();
    const { pool, inserts } = poolSeam(PROVEDOR_POR_ASSINATURA);

    const reservation = vi.fn(recordThatFailure(errorOfReserve()));
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfSignature()),
      openai: reservation,
      anthropic: recordOk,
      fake: recordOk,
    } as never;
    const { log, linhas: rows } = logThatEscuta();

    let launched: unknown = null;
    try {
      await runModelCall(
        pool,
        cfgWithReserve,
        { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
        { registry: record, log },
      );
    } catch (e) {
      launched = e;
    }



    expect(launched, "a queda deixou de subir o erro da reserva").toBeInstanceOf(Error);
    expect((launched as Error).message).toContain(MESSAGE_OF_RESERVE);
    expect(reservation, "a reserva foi tentada mais de uma vez").toHaveBeenCalledTimes(1);

    const row = inserts.find((i) => i.sql.includes("'erro'"));
    expect(row, "a falha que o operador investiga não foi registrada").toBeDefined();
    const messageRecorded = String(row!.params[9]);
    expect(messageRecorded, "o erro da assinatura foi apagado pelo da reserva").toContain(
      MESSAGE_OF_SIGNATURE,
    );
    expect(messageRecorded, "o erro da reserva sumiu do registro").toContain(MESSAGE_OF_RESERVE);
    expect(messageRecorded, "o http_status da assinatura não chegou ao registro").toContain("401");


    expect(messageRecorded).toMatch(/assinatura/i);
    expect(messageRecorded).toMatch(/reserva/i);

    expect(messageRecorded).not.toContain(SECRET_OF_SIGNATURE);
    expect(messageRecorded).not.toContain(SECRET_OF_RESERVE);


    const notice = rows.find((l) => l.mensagem.includes("caiu na reserva"));
    expect(notice, "o aviso da queda sumiu").toBeDefined();
    expect(notice!.campos.http_status_da_assinatura).toBe(401);
    expect(String(notice!.campos.erro_da_assinatura)).toContain(MESSAGE_OF_SIGNATURE);
    expect(String(notice!.campos.erro_da_assinatura)).not.toContain(SECRET_OF_SIGNATURE);


    const failureEnd = rows.filter((l) => l.mensagem === "llm: chamada falhou").at(-1);
    expect(failureEnd, "o log da falha final sumiu").toBeDefined();
    expect(failureEnd!.campos.http_status_da_assinatura).toBe(401);
    expect(String(failureEnd!.campos.erro_da_assinatura)).toContain(MESSAGE_OF_SIGNATURE);
    expect(String(failureEnd!.campos.erro_da_assinatura)).not.toContain(SECRET_OF_SIGNATURE);
    expect(String(failureEnd!.campos.error_message)).toContain(MESSAGE_OF_RESERVE);
    expect(String(failureEnd!.campos.error_message)).not.toContain(SECRET_OF_RESERVE);
  });

  it("without a drop, the record is as usual — no more fields", async () => {
    (state.fake as FakeSupabase).linha = rowLogin();
    const { pool, inserts } = poolSeam(PROVEDOR_POR_ASSINATURA);
    const record = {
      [PROVEDOR_POR_ASSINATURA]: recordThatFailure(errorOfSignature()),
      openai: recordOk,
      anthropic: recordOk,
      fake: recordOk,
    } as never;
    const { log, linhas: rows } = logThatEscuta();

    let launched: unknown = null;
    try {
      await runModelCall(
        pool,
        cfgWithoutReserve,
        { tenantId: ORG, purpose: "agent_turn", messages: [{ role: "user", content: "oi" }] },
        { registry: record, log },
      );
    } catch (e) {
      launched = e;
    }

    expect(launched, "sem reserva o erro ORIGINAL tem de subir").toBeInstanceOf(Error);
    expect((launched as Error).message).toContain(MESSAGE_OF_SIGNATURE);
    const row = inserts.find((i) => i.sql.includes("'erro'"));
    const messageRecorded = String(row!.params[9]);
    expect(messageRecorded).toContain(MESSAGE_OF_SIGNATURE);
    expect(messageRecorded, "houve composição sem segunda falha").not.toMatch(/reserva/i);
    expect(rows.find((l) => l.mensagem.includes("caiu na reserva"))).toBeUndefined();
    const failureEnd = rows.filter((l) => l.mensagem === "llm: chamada falhou").at(-1);
    expect(failureEnd!.campos.erro_da_assinatura, "campo extra sem queda").toBeUndefined();
    expect(failureEnd!.campos.http_status_da_assinatura).toBeUndefined();
  });
});
