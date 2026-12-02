import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string | undefined> = {};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));

import {
  validateElevenLabsKey,
  validateOpenRouterKey,
  validateProviderKey,
  validateTypeSafeKey,
} from "@/lib/ai/provider-validators";

const calls: string[] = [];

function fakeFetch(responses: Record<string, { status: number; body?: unknown }>) {
  return vi.fn(async (url: string) => {
    calls.push(url);
    const key = Object.keys(responses).find((k) => url.includes(k));
    const r = key ? responses[key]! : { status: 404 };
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      json: async () => r.body ?? {},
    } as unknown as Response;
  });
}

beforeEach(() => {

  delete envMock.OPENROUTER_BASE_URL;
  delete envMock.JEV_API_BASE_URL;
});

afterEach(() => {
  calls.length = 0;
  vi.unstubAllGlobals();
});

describe("validateOpenRouterKey", () => {
  it("rejects a key OpenRouter does not recognize", async () => {

    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/api/v1/key": { status: 401 }, "/api/v1/models": { status: 200 } }),
    );
    const r = await validateOpenRouterKey("sk-or-...iste");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("auth_failed_401");
  });

  it("accepts a good key and returns the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({
        "/api/v1/key": { status: 200, body: { data: { label: "x" } } },
        "/api/v1/models": { status: 200, body: { data: [{ id: "minimax/minimax-m3:free" }] } },
      }),
    );
    const r = await validateOpenRouterKey("sk-or-v1-boa");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual(["minimax/minimax-m3:free"]);
  });

  it("catalog downtime does not reject an already validated key", async () => {


    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/api/v1/key": { status: 200 }, "/api/v1/models": { status: 503 } }),
    );
    const r = await validateOpenRouterKey("sk-or-v1-boa");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual([]);
  });

  it("PROOF uses the authenticated endpoint, called first", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/api/v1/key": { status: 200 }, "/api/v1/models": { status: 200 } }),
    );
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(calls[0]).toContain("/api/v1/key");
  });
});

describe("OpenRouter base comes from OPENROUTER_BASE_URL", () => {
  const root = "https://gateway.interno.exemplo";
  const withApiV1 = `${root}/api/v1`;

  it("the requested URL changes with the variable and reverts without it", async () => {


    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/key": { status: 200 }, "/models": { status: 200, body: { data: [] } } }),
    );

    envMock.OPENROUTER_BASE_URL = withApiV1;
    const withGateway = await validateOpenRouterKey("sk-or-v1-boa");
    expect(withGateway.ok).toBe(true);

    delete envMock.OPENROUTER_BASE_URL;
    const withoutGateway = await validateOpenRouterKey("sk-or-v1-boa");
    expect(withoutGateway.ok).toBe(true);

    expect(calls).toEqual([
      `${withApiV1}/key`,
      `${withApiV1}/models`,
      "https://openrouter.ai/api/v1/key",
      "https://openrouter.ai/api/v1/models",
    ]);
  });

  it("without the variable, uses the OpenRouter address", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/key": { status: 200 }, "/models": { status: 200, body: { data: [] } } }),
    );
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(calls).toEqual([
      "https://openrouter.ai/api/v1/key",
      "https://openrouter.ai/api/v1/models",
    ]);
  });

  it("an empty variable (as in .env.example) does not build a relative address", async () => {


    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/key": { status: 200 }, "/models": { status: 200, body: { data: [] } } }),
    );
    envMock.OPENROUTER_BASE_URL = "";
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(calls).toEqual([
      "https://openrouter.ai/api/v1/key",
      "https://openrouter.ai/api/v1/models",
    ]);
  });

  it("the variable may be a root: no /api/v1 appended", async () => {


    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/key": { status: 200 }, "/models": { status: 200, body: { data: [] } } }),
    );
    envMock.OPENROUTER_BASE_URL = root;
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(calls).toEqual([`${root}/key`, `${root}/models`]);
  });

  it("a trailing slash in the variable does not produce a doubled joining slash", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({ "/key": { status: 200 }, "/models": { status: 200, body: { data: [] } } }),
    );
    envMock.OPENROUTER_BASE_URL = `${withApiV1}/`;
    await validateOpenRouterKey("sk-or-v1-boa");
    expect(calls).toEqual([`${withApiV1}/key`, `${withApiV1}/models`]);
  });
});

describe("custom gateway via OPENROUTER_BASE_URL without /key (#1376)", () => {
  const customBase = "https://custom-gateway.internal/v1";

  it("a custom-gateway /key 404 validates through the /models catalog", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({
        "/key": { status: 404 },
        "/models": { status: 200, body: { data: [{ id: "custom/llama-3.3-70b" }] } },
      }),
    );
    envMock.OPENROUTER_BASE_URL = customBase;
    const r = await validateOpenRouterKey("sk-custom-key");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual(["custom/llama-3.3-70b"]);
    expect(calls).toEqual([`${customBase}/key`, `${customBase}/models`]);
  });

  it("/key 404 plus /models 401 returns auth_failed_401", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({
        "/key": { status: 404 },
        "/models": { status: 401 },
      }),
    );
    envMock.OPENROUTER_BASE_URL = customBase;
    const r = await validateOpenRouterKey("sk-invalid-key");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("auth_failed_401");
  });

  it("official OpenRouter /key 404 (without OPENROUTER_BASE_URL) retains provider_status_404", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({
        "/key": { status: 404 },
        "/models": { status: 200, body: { data: [] } },
      }),
    );
    delete envMock.OPENROUTER_BASE_URL;
    const r = await validateOpenRouterKey("sk-or-v1-any");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("provider_status_404");
  });
});


describe("validateTypeSafeKey", () => {
  const CATALOG = {
    models: [
      { name: "jev-latest", description: "x", release_date: "2026-09-01" },
      { name: "jev-preview", description: "x", release_date: "2026-09-01" },
    ],
  };

  it("good key: requests the AUTHENTICATED endpoint with Bearer and returns names", async () => {
    const fakeJevFetch = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(url);
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer apikey_boa");
      return { ok: true, status: 200, json: async () => CATALOG } as unknown as Response;
    });
    vi.stubGlobal("fetch", fakeJevFetch);
    const r = await validateTypeSafeKey("apikey_boa");
    expect(r).toEqual({ ok: true, models: ["jev-latest", "jev-preview"] });
    expect(calls).toEqual(["https://api.typesafe.ai/v1/models"]);
  });

  it.each([401, 403])("HTTP %i means a rejected key in screen vocabulary", async (status) => {
    vi.stubGlobal("fetch", fakeFetch({ "/v1/models": { status } }));
    const r = await validateTypeSafeKey("apikey_ruim");
    expect(r).toEqual({ ok: false, error: "auth_failed_401" });
  });

  it("other vendor failures are not mistaken for bad keys", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/v1/models": { status: 503 } }));
    expect(await validateTypeSafeKey("apikey_x")).toEqual({ ok: false, error: "provider_status_503" });
  });

  it("address follows the installation (e2e stub validates through the same path)", async () => {
    envMock.JEV_API_BASE_URL = "http://127.0.0.1:4010/";
    vi.stubGlobal("fetch", fakeFetch({ "/v1/models": { status: 200, body: CATALOG } }));
    await validateTypeSafeKey("apikey_x");
    expect(calls).toEqual(["http://127.0.0.1:4010/v1/models"]);
  });

  it("provider dispatch reaches it rather than unknown_provider", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/v1/models": { status: 401 } }));
    const r = await validateProviderKey("typesafe", "apikey_x");
    expect(r).toEqual({ ok: false, error: "auth_failed_401" });
    expect(calls).toEqual(["https://api.typesafe.ai/v1/models"]);
  });
});

describe("validateElevenLabsKey", () => {
  it("rejects a key ElevenLabs does not recognize", async () => {
    vi.stubGlobal("fetch", fakeFetch({ "/v1/voices": { status: 401 } }));
    const r = await validateElevenLabsKey("sk_nao-existe");
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.error).toBe("auth_failed_401");
  });

  it("accepts a good key and returns account voice_id values", async () => {
    vi.stubGlobal(
      "fetch",
      fakeFetch({
        "/v1/voices": {
          status: 200,
          body: { voices: [{ voice_id: "abc123", name: "Bella" }] },
        },
      }),
    );
    const r = await validateElevenLabsKey("sk_boa");
    expect(r.ok).toBe(true);
    expect(r.ok === true && r.models).toEqual(["abc123"]);
  });

  it("deliberately uses the xi-api-key header, not Authorization", async () => {


    let seenHeader: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const headers = init?.headers as Record<string, string> | undefined;
        seenHeader = headers?.["xi-api-key"] ?? null;
        return { ok: true, status: 200, json: async () => ({ voices: [] }) } as unknown as Response;
      }),
    );
    await validateElevenLabsKey("sk_boa");
    expect(seenHeader).toBe("sk_boa");
  });
});
