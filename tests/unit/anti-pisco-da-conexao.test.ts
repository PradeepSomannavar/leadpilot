import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-do-anti-pisco";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SECRET, INTERNAL_SECRET: "" },
}));

vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  resolveZernioCreds: async () => ({
    accountId: "conta-1",
    apiKey: "chave",
    baseUrl: "https://z.example",
    source: "session" as const,
  }),
}));

const sincronizou = vi.fn();
vi.mock("@/lib/channels/health", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  synchronizeConnectionHealth: (...args: unknown[]) => {
    sincronizou(...args);
    return Promise.resolve("avisado");
  },
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

let rows: Array<Record<string, unknown>> = [];
const updates: Array<{ tabela: string; patch: Record<string, unknown> }> = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "is", "eq"]) chain[m] = () => chain;
      chain.update = (patch: Record<string, unknown>) => {
        updates.push({ tabela: table, patch });
        return chain;
      };
      chain.limit = async () => ({ data: rows, error: null });
      chain.maybeSingle = async () => ({ data: null, error: null });
      return chain;
    },
  }),
}));

import { DISCONNECT_CONFIRMATIONS, judgeDisconnect } from "@/lib/channels/health";

const OF_PE = { reachable: true, status: "WORKING", detail: null };
const CAIDO = { reachable: true, status: "STOPPED", detail: null };
const NOT_KNOW = { reachable: false, status: null, detail: "ECONNRESET" };

describe("the rule: the pisco does not turn into a fall", () => {
  it("the FIRST bad observation confirms nothing", () => {
    const r = judgeDisconnect(CAIDO, 0);
    expect(r.confirmada, "acreditou na queda na primeira tentativa").toBe(false);
    expect(r.contador).toBe(1);
  });

  it("the second one in a row confirms — the threshold is the declared one", () => {
    expect(judgeDisconnect(CAIDO, 1).confirmada).toBe(true);
    expect(judgeDisconnect(CAIDO, DISCONNECT_CONFIRMATIONS - 1).confirmada).toBe(true);
    expect(judgeDisconnect(CAIDO, DISCONNECT_CONFIRMATIONS - 2).confirmada).toBe(false);

    expect(judgeDisconnect(CAIDO, DISCONNECT_CONFIRMATIONS)).toEqual({ confirmada: true, contador: DISCONNECT_CONFIRMATIONS });
  });

  it("a GOOD observation resets the counter immediately — the return does not wait for confirmation", () => {

    expect(judgeDisconnect(OF_PE, 1)).toEqual({ confirmada: false, contador: 0 });
    expect(judgeDisconnect(OF_PE, 5).contador).toBe(0);
  });

  it("'I couldn't ask' counts as bad", () => {


    expect(judgeDisconnect(NOT_KNOW, 0).contador).toBe(1);
    expect(judgeDisconnect(NOT_KNOW, 1).confirmada).toBe(true);
  });

  it("status that is not in the alarm list does not count as bad", () => {


    expect(judgeDisconnect({ reachable: true, status: "STARTING", detail: null }, 1).contador).toBe(0);
  });
});

function session(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sess-oficial",
    organization_id: "org-1",
    status: "WORKING",
    status_reason: null,
    display_name: "Loja Centro",
    phone_number: null,
    archived_at: null,
    consecutive_health_fails: 0,
    provider: "zernio",
    waha_session_name: null,
    meta_phone_number_id: null,
    zernio_account_id: "conta-1",
    datafy_phone_number_id: null,
    ...over,
  };
}


function probe(status: "connected" | "disconnected") {
  return vi.fn(async () =>
    new Response(
      JSON.stringify({
        status: status === "connected" ? "healthy" : "unhealthy",
        messagingRestriction: null,
        platformConnection: { status, phoneStatus: status === "connected" ? "CONNECTED" : null, metaError: null },
      }),
      { status: 200 },
    ),
  );
}

async function run(): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const res = await GET({ headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never);
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Record<string, unknown> }).data;
}

const writes = (column: string) =>
  updates.filter((u) => u.tabela === "channel_sessions" && column in u.patch).map((u) => u.patch[column]);

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  updates.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the wiring in the lookout, by the route", () => {
  it("⭐ bad first probe: the counter goes up, but neither the status changes nor the warning is requested", async () => {
    rows = [session()];
    vi.stubGlobal("fetch", probe("disconnected"));

    const body = await run();

    expect(writes("consecutive_health_fails")).toEqual([1]);
    expect(writes("status"), "o pisco virou queda no banco").toEqual([]);
    expect(sincronizou, "o pisco abriu aviso de queda").not.toHaveBeenCalled();
    expect(body.aguardando_confirmacao).toBe(1);
  });

  it("⭐ second bad probe in a row: the drop is worth it — status at the bank and notice requested", async () => {
    rows = [session({ consecutive_health_fails: 1 })];
    vi.stubGlobal("fetch", probe("disconnected"));

    await run();

    expect(writes("consecutive_health_fails")).toEqual([2]);
    expect(writes("status")).toEqual(["FAILED"]);
    expect(sincronizou).toHaveBeenCalledOnce();
  });

  it("the return doesn't wait: a good probe after a blink resets the counter and follows the normal path", async () => {
    rows = [session({ consecutive_health_fails: 1 })];
    vi.stubGlobal("fetch", probe("connected"));

    await run();

    expect(writes("consecutive_health_fails")).toEqual([0]);
    expect(sincronizou).toHaveBeenCalledOnce();
  });

  it("control: standing and no previous blink — no counter writing (common round does not pay UPDATE)", async () => {
    rows = [session()];
    vi.stubGlobal("fetch", probe("connected"));

    await run();

    expect(writes("consecutive_health_fails")).toEqual([]);
    expect(sincronizou).toHaveBeenCalledOnce();
  });
});
