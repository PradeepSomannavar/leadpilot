import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  send: vi.fn(),
  audit: vi.fn(),
  guard: vi.fn(),
  continuation: vi.fn(),
  boundary: vi.fn(),
  preflight: vi.fn(),
  authorize: vi.fn(),
  knobs: vi.fn(),
  open: vi.fn(),
  prospeccaoAberta: vi.fn(),
  pacing: vi.fn(),
  prepare: vi.fn(),
  preparo: vi.fn(),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: mocks.send }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/agent-engine/agent/abordagem-de-formulario", () => ({
  generateFormOutreach: mocks.generate,
}));
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({ llmEdgeConfigFromEnv: () => ({}) }));
vi.mock("@/lib/customer-service/origem", () => ({
  assertServiceBoundarySupabase: mocks.boundary,
  beginServiceAtOrigin: vi.fn(),
}));
vi.mock("@/lib/customer-service/fronteira", () => ({ parseServiceBoundary: (x: unknown) => x }));
vi.mock("@/lib/ai/elegibilidade/autorizacao", () => ({ authorizeContactForAi: mocks.authorize }));
vi.mock("@/lib/ai/elegibilidade/consulta-pre-go-live", () => ({
  decideChannelPreGoLiveViaSupabase: mocks.preflight,
}));
vi.mock("@/lib/prospecting/guard", () => ({
  assertProspectingDelivery: mocks.guard,
  assertProspectingContinuation: mocks.continuation,

  contactVetoBeforeSlot: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: mocks.knobs,
  loadPacingState: vi.fn().mockResolvedValue({ sentToday: 0 }),
  recordSend: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/agent-engine/pacing/engine", () => ({
  isSendWindowOpen: mocks.open,
  isProspectingWindowOpen: mocks.prospeccaoAberta,
  decidePacing: mocks.pacing,
  nextWindowOpening: () => new Date(Date.now() + 3600000),
  nextProspectingOpening: () => new Date(Date.now() + 3600000),
  warmupCapFor: (age: number, steps: Array<{ minAgeDays: number; cap: number | null }>) => {
    let cap: number | null = steps[0]?.cap ?? null;
    for (const d of steps) if (age >= d.minAgeDays) cap = d.cap;
    return cap;
  },
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/prospecting/store", () => ({
  withProspectingLock: vi.fn(),
  synchronizeSearch: vi.fn(),
  validateConfig: vi.fn().mockResolvedValue(undefined),
  prepareCandidateAtSend: mocks.prepare,
}));
vi.mock("@/lib/prospecting/preparo", () => ({ prepareCandidates: mocks.preparo }));

import { recordSend } from "@/lib/agent-engine/pacing/store";
import { assertChannelAvailable } from "@/lib/prospecting/canal-da-campanha";
import { withProspectingLock, type Campaign } from "@/lib/prospecting/store";
import { ProspectingError } from "@/lib/prospecting/provider";
import { tickProspecting } from "@/lib/prospecting/worker";

const ORG = "10000000-0000-4000-8000-000000000001";
const CHANNEL = "20000000-0000-4000-8000-00000000000a";
const CHANNEL_B = "20000000-0000-4000-8000-00000000000b";
const CAMPAIGN = "30000000-0000-4000-8000-00000000000a";
const CAMPAIGN_B = "30000000-0000-4000-8000-00000000000b";


function campaign(id: string, channel: string, extra: Partial<Campaign> = {}): Campaign {
  return {
    id,
    organization_id: ORG,
    name: `Campanha ${id.slice(-1)}`,
    search: { niche: "n", location: "l" } as Campaign["search"],
    config: {
      agent_id: id,
      channel_session_id: channel,
      pipeline_id: id,
      stage_id: id,
      qualified_stage_id: "10000000-0000-4000-8000-000000000002",
      instruction: "Oferta definida pelo operador",
      qualification: "Necessidade confirmada pela pessoa",
      ofertas: ["site"],
      daily_limit: 10,
      interval_minutes: 15,
      legal_basis_ref: "LIA-example",
    } as unknown as Campaign["config"],
    status: "running",
    search_status: "succeeded",
    run_id: null,
    dataset_id: null,
    next_send_at: new Date(0),
    created_at: new Date(0),
    error: null,
    channel_session_id: channel,
    channel_down_since: null,
    ...extra,
  };
}

const candidate = (id: string) => ({
  id: `cand-${id.slice(-1)}`,
  organization_id: ORG,
  campaign_id: id,
  contact_id: id,
  conversation_id: id,
  message_id: `msg-${id.slice(-1)}`,
  phone: "+551****0000",
  service_boundary: { conversation_id: id },
  status: "queued",
  selected: true,
  lead_id: null,
  data: { name: "Example", socials: [] },
});

function database(opts: {
  rodando: Campaign[];
  relidas?: Record<string, Campaign | null>;
  contagens?: (channel: string) => { campaign: number; total: number; last_attempt?: Date | null };
  canalSumiu?: boolean;
}) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    calls.push([sql, params]);
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
    if (sql.includes("pg_advisory_unlock")) return { rows: [] };
    if (sql.startsWith("select pc.organization_id")) return { rows: [{ organization_id: ORG }] };
    if (sql.includes("order by next_send_at,id")) return { rows: opts.rodando };
    if (
      sql.startsWith(
        "select * from prospecting_campaigns where organization_id=$1 and status='running' and id=$2",
      )
    ) {
      const id = String(params?.[1]);


      const c =
        opts.relidas && id in opts.relidas
          ? opts.relidas[id]
          : (opts.rodando.find((x) => x.id === id) ?? null);
      return { rows: c && c.status === "running" ? [c] : [] };
    }
    if (sql.includes("count(*) filter")) {
      const channel = String(params?.[2]);
      const c = opts.contagens?.(channel) ?? { campaign: 0, total: 0 };
      return { rows: [{ retry_at: null, last_attempt: null, ...c }] };
    }
    if (sql.startsWith("select daily_message_limit"))
      return { rows: opts.canalSumiu ? [] : [{ daily_message_limit: 50 }] };
    if (sql.startsWith("select * from prospecting_candidates"))
      return { rows: [candidate(String(params?.[1]))] };
    if (/^select (a\.)?published_version_id/.test(sql))
      return { rows: [{ published_version_id: ORG, operation_revision: 1 }] };
    return { rows: [] };
  });
  return { query, release: vi.fn(), chamadas: calls };
}

function buildTick(db: ReturnType<typeof database>) {
  (withProspectingLock as unknown as ReturnType<typeof vi.fn>).mockImplementation(
    async (p: unknown, _o: unknown, fn: (d: unknown) => Promise<unknown>) => fn(db),
  );
  return tickProspecting({ query: db.query, connect: async () => db } as never, {} as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.knobs.mockResolvedValue({ knobs: {}, numberActivatedAt: null });
  mocks.open.mockReturnValue(true);
  mocks.prospeccaoAberta.mockReturnValue(true);
  mocks.pacing.mockReturnValue({ allow: true, waitMs: 0 });
  mocks.preflight.mockResolvedValue({ permite: true });
  mocks.guard.mockResolvedValue(undefined);
  mocks.continuation.mockResolvedValue(undefined);
  mocks.boundary.mockResolvedValue(undefined);
  mocks.generate.mockResolvedValue({
    ok: true,
    texto: "Olá. Posso entender como vocês atendem hoje?",
  });
  mocks.authorize.mockResolvedValue({ ok: true });
  mocks.send.mockResolvedValue({ status: "sent" });
});

describe("prospecting tick: one campaign per NUMBER (#3896)", () => {
  it("GREEN: two campaigns running on different numbers SEND both in the same round", async () => {
    const a = campaign(CAMPAIGN, CHANNEL);
    const b = campaign(CAMPAIGN_B, CHANNEL_B);
    await buildTick(database({ rodando: [a, b] }));
    expect(mocks.send).toHaveBeenCalledTimes(2);
    const channels = vi.mocked(recordSend).mock.calls.map((c) => c[2]);
    expect(channels).toEqual([CHANNEL, CHANNEL_B]);
  });

  it("the order of the claim is deterministic: `order by next_send_at,id` (without it, which one sent would vary)", async () => {
    const db = database({ rodando: [campaign(CAMPAIGN, CHANNEL)] });
    await buildTick(db);
    const claim = db.chamadas.find(([sql]) => sql.includes("order by next_send_at,id"))?.[0];
    expect(claim).toBeDefined();
    expect(claim).toMatch(/organization_id=\$1/);
    expect(claim).toMatch(/status='running'/);
  });

  it("OPPOSITE SIDE (b/e): campaign paused between selection and her turn DOES NOT send — re-reading before sending is the fence", async () => {
    const a = campaign(CAMPAIGN, CHANNEL);
    const b = campaign(CAMPAIGN_B, CHANNEL_B);
    await buildTick(
      database({ rodando: [a, b], relidas: { [CAMPAIGN]: { ...a, status: "paused" } } }),
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({
      agentOperation: { agentId: CAMPAIGN_B },
    });
  });

  it("OPPOSITE SIDE (e): what was stuck in `sending` after a restart becomes `failed`, never returns to the queue", async () => {
    const db = database({ rodando: [] });
    await buildTick(db);
    const recovery = db.chamadas.find(([sql]) =>
      sql.includes("status='sending' and attempted_at"),
    )?.[0];
    expect(recovery).toBeDefined();
    expect(recovery).toMatch(/status='failed'/);
    expect(recovery).not.toMatch(/status='queued'/);
  });

  it("OPPOSITE SIDE (f): connection that disappeared/was archived does not receive sending", async () => {
    await buildTick(database({ rodando: [campaign(CAMPAIGN, CHANNEL)], canalSumiu: true }));
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("the 180 s tick period is valid BETWEEN campaigns from the same organization, not just between organizations", async () => {


    let now = 1_000_000_000_000;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    mocks.send.mockImplementation(async () => {
      now += 181_000;
      return { status: "sent" };
    });
    try {
      await buildTick(
        database({ rodando: [campaign(CAMPAIGN, CHANNEL), campaign(CAMPAIGN_B, CHANNEL_B)] }),
      );
    } finally {
      clock.mockRestore();
    }
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});

describe("ceiling and ranges are BY NUMBER (#3896)", () => {
  it("counting is done by the campaign channel, not by the organization", async () => {
    const db = database({ rodando: [campaign(CAMPAIGN, CHANNEL)] });
    await buildTick(db);
    const count = db.chamadas.find(([sql]) => sql.includes("count(*) filter"));
    expect(count?.[0]).toMatch(/pc\.channel_session_id=\$3/);
    expect(count?.[1]).toEqual([ORG, CAMPAIGN, CHANNEL]);
  });

  it("OPPOSITE SIDE (d): channel A at ceiling of 50 DOES NOT prevent channel B from sending", async () => {
    const a = campaign(CAMPAIGN, CHANNEL);
    const b = campaign(CAMPAIGN_B, CHANNEL_B);
    await buildTick(
      database({
        rodando: [a, b],
        contagens: (channel) =>
          channel === CHANNEL ? { campaign: 50, total: 50 } : { campaign: 0, total: 0 },
      }),
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({
      agentOperation: { agentId: CAMPAIGN_B },
    });
  });

  it("OPPOSITE SIDE (d): recent attempt at number A holds A — and DOES NOT hold B", async () => {
    const a = campaign(CAMPAIGN, CHANNEL);
    const b = campaign(CAMPAIGN_B, CHANNEL_B);
    const now = new Date();
    await buildTick(
      database({
        rodando: [a, b],

        contagens: (channel) =>
          channel === CHANNEL
            ? { campaign: 1, total: 1, last_attempt: now }
            : { campaign: 0, total: 0, last_attempt: null },
      }),
    );


    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send.mock.calls[0]?.[1]).toMatchObject({
      agentOperation: { agentId: CAMPAIGN_B },
    });
  });
});

describe("`assertCanalLivre`: the lock is numbered, with the name of whoever occupies it", () => {
  function customer(busy: { id: string; name: string } | null) {
    return {
      query: vi.fn(async () => ({ rows: busy ? [busy] : [] })),
    } as never;
  }

  it("OPPOSITE SIDE (a): same number remains blocked, with 409 and `prospecting_channel_busy`", async () => {
    const error = await assertChannelAvailable(
      customer({ id: CAMPAIGN, name: "Campanha A" }),
      ORG,
      CAMPAIGN_B,
      CHANNEL,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProspectingError);
    expect((error as ProspectingError).status).toBe(409);
    expect((error as ProspectingError).codigo).toBe("prospecting_channel_busy");
    expect((error as ProspectingError).detalhes).toEqual({
      campaign_id: CAMPAIGN,
      campaign_name: "Campanha A",
    });
    expect((error as ProspectingError).message).toContain("Campanha A");
  });

  it("GREEN: different number passes", async () => {
    await expect(
      assertChannelAvailable(customer(null), ORG, CAMPAIGN_B, CHANNEL_B),
    ).resolves.toBeUndefined();
  });

  it("OPPOSITE SIDE (b): paused/closed does not occupy — the query only looks at `running`", async () => {
    const db = customer(null);
    await assertChannelAvailable(db, ORG, CAMPAIGN_B, CHANNEL);
    const [sql, params] = (db as unknown as { query: { mock: { calls: [string, unknown[]][] } } })
      .query.mock.calls[0]!;
    expect(sql).toMatch(/status='running'/);
    expect(params).toEqual([ORG, CHANNEL, CAMPAIGN_B]);
  });

  it("OPPOSITE SIDE (c): the query belongs to the ORGANIZATION — another organization's campaign never occupies this number", async () => {
    const db = customer(null);
    await assertChannelAvailable(db, ORG, CAMPAIGN_B, CHANNEL);
    const [sql] = (db as unknown as { query: { mock: { calls: [string, unknown[]][] } } }).query
      .mock.calls[0]!;
    expect(sql).toMatch(/organization_id=\$1/);
    expect(sql).toMatch(/id<>\$3/);
  });

  it("campaign without number (draft never started) is not stopped by mistake", async () => {
    const db = customer({ id: CAMPAIGN, name: "A" });
    await expect(assertChannelAvailable(db, ORG, CAMPAIGN_B, null)).resolves.toBeUndefined();
  });
});
