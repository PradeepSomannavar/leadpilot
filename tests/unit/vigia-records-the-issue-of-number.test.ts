import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "segredo-do-vigia-do-defeito";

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
      chain.maybeSingle = async () => ({ data: table === "organizations" ? { locale: "es" } : null, error: null });
      return chain;
    },
  }),
}));

function session(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "sess-oficial",
    organization_id: "org-1",
    status: "WORKING",
    status_reason: null,
    display_name: "Loja Centro",
    phone_number: null,
    archived_at: null,
    provider: "zernio",
    waha_session_name: null,
    meta_phone_number_id: null,
    zernio_account_id: "conta-1",
    datafy_phone_number_id: null,
    ...over,
  };
}

function probe(platformConnection: Record<string, unknown>) {
  return vi.fn(async () =>
    new Response(JSON.stringify({ status: "healthy", messagingRestriction: null, platformConnection }), { status: 200 }),
  );
}

async function run() {
  const { GET } = await import("@/app/api/v1/cron/channel-health/route");
  const response = await GET({ headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never);
  return response.status;
}

const reasonsRecorded = () =>
  updates.filter((u) => u.tabela === "channel_sessions" && "status_reason" in u.patch).map((u) => u.patch.status_reason);

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  updates.length = 0;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the watchman and the reason for the standing number", () => {
  it("⭐ the probe says that the number is not received: the reason goes to the bank, the status does not change, and the warning comes out in the organization's language", async () => {
    rows = [session()];
    vi.stubGlobal("fetch", probe({ status: "connected", phoneStatus: "CONNECTED", metaError: null, inboundWebhookSubscribed: false }));

    expect(await run()).toBe(200);

    expect(reasonsRecorded()).toEqual(["numero_nao_recebe_mensagens"]);
    expect(
      updates.some((u) => u.tabela === "channel_sessions" && "status" in u.patch),
      "o vigia mudou o status — barrar o envio é pior que o defeito",
    ).toBe(false);
    expect(sincronizou).toHaveBeenCalledOnce();
    const args = sincronizou.mock.calls[0]!;
    expect(args[2]).toMatchObject({ status: "WORKING", detail: "numero_nao_recebe_mensagens" });
    expect(args[5], "unsupported locale falls back to English").toBe("en");
  });

  it("⭐ the probe comes back clean: the motif that the watchman recorded is clean", async () => {
    rows = [session({ status_reason: "numero_nao_recebe_mensagens" })];
    vi.stubGlobal("fetch", probe({ status: "connected", phoneStatus: "CONNECTED", metaError: null, inboundWebhookSubscribed: true }));

    await run();

    expect(reasonsRecorded()).toEqual([null]);
  });

  it("⭐ the probe does not report receipt: the reason remains, and the notice rule receives what is open", async () => {
    rows = [session({ status_reason: "numero_nao_recebe_mensagens" })];
    vi.stubGlobal("fetch", probe({ status: "connected", phoneStatus: "CONNECTED", metaError: null, inboundWebhookSubscribed: null }));

    await run();

    expect(reasonsRecorded()).toEqual([]);
    const args = sincronizou.mock.calls[0]!;
    expect(args[1]).toMatchObject({ status_reason: "numero_nao_recebe_mensagens" });
    expect(args[2]).toMatchObject({ defeitosSemMedida: ["nao_recebe"] });
  });

  it("control: integer with no motif recorded — no motif written", async () => {
    rows = [session()];
    vi.stubGlobal("fetch", probe({ status: "connected", phoneStatus: "CONNECTED", metaError: null, inboundWebhookSubscribed: true }));

    await run();

    expect(reasonsRecorded()).toEqual([]);
    expect(sincronizou.mock.calls[0]![5]).toBe("en");
  });
});
