import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-de-cron-da-voz";

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_CRON_SECRET: SECRET, INTERNAL_SECRET: "" },
}));

vi.mock("@/lib/waha/client", () => ({ getWahaClient: () => null }));

const sincronizou = vi.fn();
vi.mock("@/lib/channels/health", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  synchronizeConnectionHealth: (...args: unknown[]) => {
    sincronizou(...args);
    return Promise.resolve("sem_mudanca");
  },
}));

const notices = vi.fn();
vi.mock("@/lib/logger", () => ({
  logger: { warn: (...a: unknown[]) => notices(...a), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));


let rows: Array<Record<string, unknown>> = [];
const updated = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "is", "eq"]) chain[m] = () => chain;
      chain.update = (patch: unknown) => {
        updated(patch);
        const p = patch as Record<string, unknown>;
        if (p && "consecutive_health_fails" in p) {
          for (const l of rows) l.consecutive_health_fails = p.consecutive_health_fails;
        }
        return chain;
      };
      chain.limit = async () => ({ data: rows, error: null });
      return chain;
    },
  }),
}));

function session(over: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "sess",
    organization_id: "org",
    status: "WORKING",
    display_name: null,
    phone_number: null,
    archived_at: null,
    provider: "waha",
    waha_session_name: "numero-de-verdade",
    meta_phone_number_id: null,
    zernio_account_id: null,
    ...over,
  };
}

async function run(): Promise<{ status: number; body: Record<string, unknown> }> {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const response = await GET({ headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never);
  const json = (await response.json()) as { data?: Record<string, unknown> };
  return { status: response.status, body: json.data ?? {} };
}

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
});

async function runUntilWrite() {
  await run();
  return run();
}

describe("the connection watchman survives a provider that he doesn't know how to consult", () => {
  it("positive control: the round checks a message channel", async () => {

    rows = [session({ id: "waha-1" })];
    const { status, body } = await runUntilWrite();
    expect(status).toBe(200);
    expect(body.verificadas).toBe(1);
    expect(sincronizou).toHaveBeenCalledTimes(1);
  });

  it("one voice call line is ignored, and the next one remains watched", async () => {
    rows = [
      session({ id: "voz", provider: "wacalls", waha_session_name: null }),
      session({ id: "waha-2" }),
    ];
    const { status, body } = await runUntilWrite();
    expect(status).toBe(200);
    expect(body.sessoes).toBe(2);

    expect(body.verificadas).toBe(1);
    expect(body.ignoradas).toBe(1);
    expect(sincronizou).toHaveBeenCalledTimes(1);

    expect(notices).not.toHaveBeenCalled();
  });

  it("provider that the bank accepts and this image does not know does not abort the round", async () => {
    rows = [
      session({ id: "futuro", provider: "provider-do-futuro", waha_session_name: null }),
      session({ id: "waha-3" }),
    ];
    const { status, body } = await runUntilWrite();
    expect(status).toBe(200);
    expect(body.verificadas).toBe(1);
    expect(notices).toHaveBeenCalledTimes(2);
    expect(sincronizou).toHaveBeenCalledTimes(1);
  });
});
