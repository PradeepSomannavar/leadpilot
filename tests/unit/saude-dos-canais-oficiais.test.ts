import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const zernioCreds = vi.fn(async () => ({
  accountId: "conta-1",
  apiKey: "chave",
  baseUrl: "https://z.example",
  source: "session" as const,
}));
const goalCreds = vi.fn(async () => ({ phoneNumberId: "555", token: "tok" }));


const ORG = "00000000-0000-4000-8000-000000000236";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) as never }));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: (...a: unknown[]) => zernioCreds(...(a as [])),
}));
vi.mock("@/lib/channels/meta/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveMetaCreds: (...a: unknown[]) => goalCreds(...(a as [])),
}));

function respondeWith(body: unknown, init: { status?: number } = {}) {
  const status = init.status ?? 200;
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: "",
    json: async () => body,
  })) as unknown as typeof fetch;
}

const fetchOriginal = globalThis.fetch;

beforeEach(() => {
  zernioCreds.mockClear();
  goalCreds.mockClear();
});
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

describe("intermediated channel", () => {
  async function health() {
    const { zernioAdapter } = await import("@/lib/channels/adapters/zernio");
    return zernioAdapter.checkHealth!({ organizationId: ORG, sessionRef: "conta-1" });
  }

  const ELO_ALIVE = {
    status: "healthy",
    platformConnection: { status: "connected", phoneStatus: "CONNECTED", metaError: null },
  };

  it("link with Meta alive → is standing", async () => {
    globalThis.fetch = respondeWith(ELO_ALIVE);
    expect(await health()).toMatchObject({ reachable: true, status: "WORKING", detail: null });
  });

  it("key refused → FAILED, which is the hidden fault that is being looked for", async () => {


    globalThis.fetch = respondeWith({}, { status: 401 });
    expect(await health()).toMatchObject({ reachable: true, status: "FAILED" });
  });

  it("account that disappeared from there → STOPPED, not FAILED", async () => {
    globalThis.fetch = respondeWith({}, { status: 404 });
    expect(await health()).toMatchObject({ reachable: true, status: "STOPPED" });
  });

  it("VALID token with the number turned off on the device side → FAILED", async () => {
    globalThis.fetch = respondeWith({
      status: "error",
      platformConnection: {
        status: "disconnected",
        phoneStatus: null,
        metaError: { code: 100, subcode: 33, message: "Unsupported get request" },
      },
    });
    const r = await health();
    expect(r.status).toBe("FAILED");
    expect(r.detail, "o código da Meta é o que diz ao operador o que fazer").toBe("meta_100_33");
  });

  it("the detail does NOT carry the raw message of the Goal", async () => {


    globalThis.fetch = respondeWith({
      platformConnection: {
        status: "disconnected",
        metaError: { code: 100, subcode: 33, message: "objeto 1234567890 do usuário fulano" },
      },
    });
    expect((await health()).detail).not.toContain("fulano");
  });

  it("inconclusive probe is I DON'T KNOW — it never 'fell'", async () => {
    globalThis.fetch = respondeWith({
      status: "warning",
      platformConnection: { status: "unknown", phoneStatus: null, metaError: null },
    });
    const r = await health();
    expect(r.reachable, "'não sei' virou queda de canal").toBe(false);
    expect(r.status, "inventou um status que não mediu").toBeNull();
  });

  it("without the link field, decides on the general verdict — and absence is not bad news", async () => {


    globalThis.fetch = respondeWith({ status: "healthy" });
    expect(await health()).toMatchObject({ reachable: true, status: "WORKING" });
  });

  it("without the link field, but the account is in error → FAILED", async () => {
    globalThis.fetch = respondeWith({ status: "error", issues: ["token expiring"] });
    expect(await health()).toMatchObject({ reachable: true, status: "FAILED" });
  });

  it("fallen network is I DON'T KNOW, never 'dropped channel'", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    const r = await health();
    expect(r.reachable, "uma oscilação de rede virou queda de canal").toBe(false);
    expect(r.status, "inventou um status que não mediu").toBeNull();
  });

  it("unexpected provider error is also I DON'T KNOW", async () => {

    globalThis.fetch = respondeWith({}, { status: 503 });
    expect(await health()).toMatchObject({ reachable: false, status: null });
  });

  it("session without credential does not become a fall alarm", async () => {
    zernioCreds.mockResolvedValue(null as never);
    expect(await health()).toMatchObject({ reachable: false, status: null });
  });

  it("asks about the ACCOUNT, on the health path — does not scan the list", async () => {
    zernioCreds.mockResolvedValue({
      accountId: "conta-1",
      apiKey: "chave",
      baseUrl: "https://z.example",
      source: "session",
    } as never);
    const espia = respondeWith(ELO_ALIVE);
    globalThis.fetch = espia;
    await health();
    const url = String((espia as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0]);
    expect(url).toContain("/v1/accounts/conta-1/health");
  });
});

describe("direct official channel", () => {
  async function health() {
    const { metaCloudAdapter: goalCloudAdapter } = await import("@/lib/channels/adapters/meta-cloud");
    return goalCloudAdapter.checkHealth!({ organizationId: ORG, sessionRef: "555" });
  }

  it("number responds → is standing", async () => {
    globalThis.fetch = respondeWith({ display_phone_number: "+595..." });
    expect(await health()).toEqual({ reachable: true, status: "WORKING", detail: null });
  });

  it("token refused → FAILED", async () => {
    globalThis.fetch = respondeWith({}, { status: 401 });
    expect(await health()).toMatchObject({ reachable: true, status: "FAILED" });
  });

  it("error in BODY with HTTP 200 is also FAILED", async () => {


    globalThis.fetch = respondeWith({ error: { message: "Session has expired", code: 190 } });
    const r = await health();
    expect(r.status).toBe("FAILED");
    expect(r.detail).toContain("expired");
  });

  it("fallen network is I DON'T KNOW", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("ETIMEDOUT");
    }) as unknown as typeof fetch;
    expect(await health()).toMatchObject({ reachable: false, status: null });
  });

  it("session without credential does not become a fall alarm", async () => {
    goalCreds.mockResolvedValue(null as never);
    expect(await health()).toMatchObject({ reachable: false, status: null });
  });
});

describe("the scan does not close what the provider opened", () => {
  let episodeRecorded: string | null = null;
  let resolved = false;

  function databaseWith(escalado: string | null) {
    episodeRecorded = null;
    resolved = false;
    return {
      from(table: string) {
        if (table === "channel_session_health") {
          const chain: Record<string, unknown> = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: async () => ({ data: { escalated_status: escalado }, error: null }),
            upsert: async (row: Record<string, unknown>) => {
              episodeRecorded = (row.escalated_status as string | null) ?? null;
              return { error: null };
            },
          };
          return chain;
        }
        const items: Record<string, unknown> = {
          insert: async () => ({ error: null }),
          update: () => {
            resolved = true;
            return items;
          },
          eq: () => items,
          then: (r: (v: unknown) => void) => Promise.resolve({ error: null }).then(r),
        };
        return items;
      },
    } as never;
  }

  const OF_PE = { reachable: true, status: "WORKING", detail: null };
  const SESSION = { id: "s-1", organization_id: "org-1", status: "WORKING" };

  it("number suspended by the provider is NOT considered resolved by the scan", async () => {


    const { sincronizarSaudeDaConexao: syncHealthOfConnection, PREFIXO_EMPURRAO: PREFIX_PUSH } = await import("@/lib/channels/health");
    const db = databaseWith(`${PREFIX_PUSH}FAILED`);
    const r = await syncHealthOfConnection(db, SESSION, OF_PE, "Comercial", "varredura");
    expect(r).toBe("sem_mudanca");
    expect(resolved, "a varredura fechou um aviso que não podia observar").toBe(false);
  });

  it("but the provider saying he came back CLOSES", async () => {


    const { sincronizarSaudeDaConexao: syncHealthOfConnection, PREFIXO_EMPURRAO: PREFIX_PUSH } = await import("@/lib/channels/health");
    const db = databaseWith(`${PREFIX_PUSH}FAILED`);
    const r = await syncHealthOfConnection(db, SESSION, OF_PE, "Comercial", "empurrao");
    expect(r).toBe("resolvido");
    expect(resolved).toBe(true);
  });

  it("and the scan continues to close what it itself opened", async () => {

    const { sincronizarSaudeDaConexao: syncHealthOfConnection } = await import("@/lib/channels/health");
    const db = databaseWith("STOPPED");
    const r = await syncHealthOfConnection(db, SESSION, OF_PE, "Sales", "varredura");
    expect(r).toBe("resolvido");
  });

  it("the provider episode is MARKED — this is what allows you to distinguish later", async () => {
    const { sincronizarSaudeDaConexao: syncHealthOfConnection, PREFIXO_EMPURRAO: PREFIX_PUSH } = await import("@/lib/channels/health");
    const db = databaseWith(null);
    await syncHealthOfConnection(
      db,
      SESSION,
      { reachable: true, status: "FAILED", detail: null },
      "Comercial",
      "empurrao",
    );
    expect(episodeRecorded).toBe(`${PREFIX_PUSH}FAILED`);
  });
});

describe("cron sees the three channels", () => {
  it("Every registered adapter knows how to respond to their own health", async () => {
    const { getAdapter, CHANNEL_CAPABILITIES } = await import("@/lib/channels");
    const mudos = Object.keys(CHANNEL_CAPABILITIES).filter(
      (p) => typeof getAdapter(p as never).checkHealth !== "function",
    );
    expect(mudos, `canais sem checkHealth: ${mudos.join(", ")}`).toEqual([]);
  });
});
