import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PACING_DEFAULTS, type PacingKnobs } from "@/lib/agent-engine/pacing/defaults";
import type * as Capabilities from "@/lib/channels/capabilities";

const { OFICIAL_DO_TESTE: OFFICIAL_OF_TEST } = vi.hoisted(() => ({ OFICIAL_DO_TESTE: "oficial-do-teste" }));

const world = vi.hoisted(() => ({
  knobs: null as unknown as PacingKnobs,

  ledger: new Map<string, Date[]>(),
  envios: [] as string[],

  corpos: [] as string[],
}));

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({ knobs: world.knobs, numberActivatedAt: null }),
  loadPacingState: async (_pool: unknown, _org: string, sessionId: string) => {
    const sends = world.ledger.get(sessionId) ?? [];
    return { lastSentAt: sends.at(-1) ?? null, sentToday: sends.length, numberActivatedAt: null };
  },
  recordSend: async (_pool: unknown, _org: string, sessionId: string, when: Date) => {
    world.ledger.set(sessionId, [...(world.ledger.get(sessionId) ?? []), when]);
  },
}));
vi.mock("@/lib/channels/capabilities", async (original) => {
  const real = await original<typeof Capabilities>();
  return {
    ...real,
    canalTemRiscoDeBanimento: (provider: string | null | undefined) =>
      provider === OFFICIAL_OF_TEST ? false : real.canalTemRiscoDeBanimento(provider),
  };
});
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: async (_admin: unknown, _org: string, contact: string, sessionId: string) => ({
    conversation_id: `conv:${contact}:${sessionId}`,
  }),
}));
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: async (
    _admin: unknown,
    ctx: { serviceBoundary: { conversation_id: string } },
    input: { body?: string },
  ) => {
    world.envios.push(ctx.serviceBoundary.conversation_id);
    world.corpos.push(input.body ?? "");
    return { id: `msg-${world.envios.length}`, status: "queued" };
  },
}));

import { NUMEROS_POR_RODADA, rodarUmaRodadaDeCampanha } from "@/lib/campanhas/rodada";

type Row = Record<string, unknown>;

const NOW = new Date("2026-10-20T14:00:00.000Z");


function fakeAdmin(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<(l: Row) => boolean> = [];
    let limit = Infinity;
    let patch: Row | null = null;
    const resolve = () => {
      const rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l))).slice(0, limit);
      if (patch) for (const l of rows) Object.assign(l, patch);
      return { data: rows, error: null, count: rows.length };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, method) {
          switch (method) {
            case "then":
              return (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok);
            case "maybeSingle":
              return async () => ({ data: resolve().data[0] ?? null, error: null });
            case "update":
              return (p: Row) => ((patch = p), b);
            case "eq":
              return (column: string, value: unknown) => {
                if (column === "organizations.status") filters.push((l) => (l.organizations as Row).status === value);
                else filters.push((l) => l[column] === value);
                return b;
              };
            case "in":
              return (column: string, values: unknown[]) => (filters.push((l) => values.includes(l[column])), b);
            case "gte":
              return (column: string, value: string) => (filters.push((l) => String(l[column] ?? "") >= value), b);
            case "not":
              return (column: string) => (filters.push((l) => l[column] != null), b);
            case "limit":
              return (n: number) => ((limit = n), b);
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  return { from: from } as never;
}

const campaign = (id: string, primary: string, startedAt: string): Row => ({
  id,
  organization_id: "org-1",
  channel_session_id: primary,
  name: id,
  message_body: "oi",
  content_version: 1,
  intervalo_segundos: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
  teto_diario: null,
  teto_horario: null,
  status: "running",
  started_at: startedAt,
  organizations: { status: "active" },
});

const pending = (id: string, campaignId: string, contact: string): Row => ({
  id,
  campaign_id: campaignId,
  status: "pending",
  sent_at: null,
  contact_id: contact,
  recipient_address: null,
  rendered_body: null,
  contacts: {
    id: contact,
    name: contact,
    display_name: null,
    phone_number: `+55819999${contact.length}0000`,
    is_blocked: false,
    is_personal: false,
    is_anonymized: false,
    consent: null,
  },
});

const channel = (id: string, status: string): Row => ({
  id,
  organization_id: "org-1",
  status,
  daily_message_limit: null,
});

beforeEach(() => {
  world.ledger.clear();
  world.envios.length = 0;
  world.corpos.length = 0;
});

describe("round: campaigns with different primary numbers share a linked number", () => {
  beforeEach(() => {
    world.knobs = { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 };
  });

  function scenario() {
    return fakeAdmin({
      campaigns: [
        campaign("camp-a", "principal-a", "2026-10-20T11:00:00.000Z"),
        campaign("camp-b", "principal-b", "2026-10-20T11:00:05.000Z"),
      ],
      campaign_recipients: [pending("r-a", "camp-a", "ana"), pending("r-b", "camp-b", "bia")],

      campaign_channel_sessions: [
        { organization_id: "org-1", campaign_id: "camp-a", channel_session_id: "vinculado" },
        { organization_id: "org-1", campaign_id: "camp-b", channel_session_id: "vinculado" },
      ],
      channel_sessions: [channel("principal-a", "STOPPED"), channel("principal-b", "STOPPED"), channel("vinculado", "WORKING")],
    });
  }

  it("⭐ linked number sends ONCE per round and the second campaign waits", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario(), NOW);
    expect(world.ledger.get("vinculado")).toHaveLength(1);
    expect(world.envios).toEqual(["conv:ana:vinculado"]);
    expect(r.enviadas).toBe(1);
    expect(r.detalhe).toContain("camp-a:enviado:");
    expect(r.detalhe).toContain("camp-b:canal:sem_numero_livre");
  });
});

describe("round: pacing allows only after its remaining interval (allow with waitMs > 0)", () => {
  beforeEach(() => {
    world.knobs = { ...PACING_DEFAULTS, throttleMs: 5_000, jitterMaxMs: 0 };
  });

  function scenario() {
    return fakeAdmin({
      campaigns: [campaign("camp-a", "principal", "2026-10-20T11:00:00.000Z")],
      campaign_recipients: [pending("r-a", "camp-a", "ana")],
      campaign_channel_sessions: [],
      channel_sessions: [channel("principal", "WORKING")],
    });
  }

  it("⭐ agent sent 2s ago with a 5s interval: campaign cannot use this number now", async () => {
    world.ledger.set("principal", [new Date(NOW.getTime() - 2_000)]);
    const r = await rodarUmaRodadaDeCampanha(scenario(), NOW);
    expect(world.envios).toEqual([]);
    expect(r.enviadas).toBe(0);
    expect(r.detalhe).toContain("camp-a:canal:sem_numero_livre");
  });

  it("control: elapsed interval after 10s allows sending", async () => {
    world.ledger.set("principal", [new Date(NOW.getTime() - 10_000)]);
    const r = await rodarUmaRodadaDeCampanha(scenario(), NOW);
    expect(world.envios).toEqual(["conv:ana:principal"]);
    expect(r.enviadas).toBe(1);
  });
});

describe("round: a number used by one campaign is another campaign's PRIMARY", () => {
  beforeEach(() => {
    world.knobs = { ...PACING_DEFAULTS };
  });

  it("⭐ across 3 rounds, B uses X all 3 times and V never sends twice in one round", async () => {
    const admin = fakeAdmin({
      campaigns: [
        campaign("camp-a", "pa", "2026-10-20T11:00:00.000Z"),
        campaign("camp-b", "V", "2026-10-20T11:00:05.000Z"),
      ],
      campaign_recipients: [
        pending("r-a1", "camp-a", "ana"),
        pending("r-a2", "camp-a", "ana2"),
        pending("r-a3", "camp-a", "ana3"),
        pending("r-b1", "camp-b", "bia"),
        pending("r-b2", "camp-b", "bia2"),
        pending("r-b3", "camp-b", "bia3"),
      ],
      campaign_channel_sessions: [
        { organization_id: "org-1", campaign_id: "camp-a", channel_session_id: "V" },
        { organization_id: "org-1", campaign_id: "camp-b", channel_session_id: "X" },
      ],
      channel_sessions: [channel("pa", "STOPPED"), channel("V", "WORKING"), channel("X", "WORKING")],
    });

    for (let run = 0; run < 3; run++) {
      const beforeV = world.ledger.get("V")?.length ?? 0;
      await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + run * 60_000));
      expect((world.ledger.get("V")?.length ?? 0) - beforeV).toBeLessThanOrEqual(1);
    }
    expect(world.envios.filter((c) => c.startsWith("conv:bia"))).toEqual([
      "conv:bia:X",
      "conv:bia2:X",
      "conv:bia3:X",
    ]);
    expect(world.ledger.get("V")).toHaveLength(3);
  });
});

describe("round: number limit counts campaigns, not the union with linked numbers", () => {
  const SEVEN = 7;

  function scenario(n: number, primary: (i: number) => Row, linked: (i: number) => Row) {
    const ids = Array.from({ length: n }, (_, i) => i);
    return fakeAdmin({
      campaigns: ids.map((i) => campaign(`camp-${i}`, `p${i}`, `2026-10-20T11:00:${String(i).padStart(2, "0")}.000Z`)),
      campaign_recipients: ids.flatMap((i) =>
        [0, 1, 2].map((k) => pending(`r-${i}-${k}`, `camp-${i}`, `c${i}x${k}`)),
      ),
      campaign_channel_sessions: ids.map((i) => ({
        organization_id: "org-1",
        campaign_id: `camp-${i}`,
        channel_session_id: `v${i}`,
      })),
      channel_sessions: ids.flatMap((i) => [primary(i), linked(i)]),
    });
  }

  async function threeRuns(admin: ReturnType<typeof fakeAdmin>) {
    for (let run = 0; run < 3; run++) {
      const before = new Map([...world.ledger].map(([n, e]) => [n, e.length]));
      await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + run * 60_000));
      for (const [number, sends] of world.ledger) {
        expect(sends.length - (before.get(number) ?? 0), `${number} na rodada ${run}`).toBeLessThanOrEqual(1);
      }
    }
    return Array.from({ length: SEVEN }, (_, i) => world.envios.filter((c) => c.startsWith(`conv:c${i}x`)).length);
  }

  for (const [name, knobs] of [
    ["PACING_DEFAULTS", { ...PACING_DEFAULTS }],
    ["throttle 0", { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 }],
  ] as const) {
    describe(name, () => {
      beforeEach(() => {
        world.knobs = knobs;
      });

      it("⭐ 7 campaigns with offline primary numbers all send 3 times across 3 rounds", async () => {
        const admin = scenario(SEVEN, (i) => channel(`p${i}`, "STOPPED"), (i) => channel(`v${i}`, "WORKING"));
        expect(await threeRuns(admin)).toEqual(Array(SEVEN).fill(3));
      });

      it("⭐ 7 campaigns with unlimited online primaries and limited linked numbers all send 3 times", async () => {

        const admin = scenario(
          SEVEN,
          (i) => channel(`p${i}`, "WORKING"),
          (i) => ({ ...channel(`v${i}`, "WORKING"), daily_message_limit: 200 }),
        );
        expect(await threeRuns(admin)).toEqual(Array(SEVEN).fill(3));
        expect([...world.ledger.keys()].every((n) => n.startsWith("v"))).toBe(true);
      });

      it("limit control: with NUMEROS_POR_RODADA + 1 campaigns, the last waits", async () => {
        const n = NUMEROS_POR_RODADA + 1;
        const admin = scenario(n, (i) => channel(`p${i}`, "STOPPED"), (i) => channel(`v${i}`, "WORKING"));
        const r = await rodarUmaRodadaDeCampanha(admin, NOW);
        expect(r.enviadas).toBe(NUMEROS_POR_RODADA);
        expect(r.detalhe).not.toContain(`camp-${n - 1}`);
        expect(world.envios.some((c) => c.startsWith(`conv:c${n - 1}x`))).toBe(false);
      });
    });
  }
});

describe("round: FAST campaign bursts and its number leaves subsequent campaigns' rotation", () => {
  beforeEach(() => {
    world.knobs = { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 };
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const withTemplate = (id: string, campaignId: string, contact: string): Row => ({
    ...pending(id, campaignId, contact),
    variables: { modelo: { "1": contact } },
  });

  function scenario(linkedOfGradual: string) {
    return fakeAdmin({
      campaigns: [
        {
          ...campaign("camp-r", "pr", "2026-10-20T11:00:00.000Z"),
          message_mode: "template",
          provider_template_name: "promo",
          provider_template_language: "pt_BR",
          velocidade: "rapida",
        },
        campaign("camp-g", "pg", "2026-10-20T11:00:05.000Z"),
      ],
      campaign_recipients: [
        withTemplate("r-r1", "camp-r", "rui"),
        withTemplate("r-r2", "camp-r", "rui2"),
        withTemplate("r-r3", "camp-r", "rui3"),
        pending("r-g1", "camp-g", "gil"),
      ],
      campaign_channel_sessions: [
        { organization_id: "org-1", campaign_id: "camp-r", channel_session_id: "V" },
        { organization_id: "org-1", campaign_id: "camp-g", channel_session_id: linkedOfGradual },
      ],
      channel_sessions: [
        channel("pr", "STOPPED"),
        channel("pg", "STOPPED"),
        { ...channel("V", "WORKING"), provider: OFFICIAL_OF_TEST },
        { ...channel("X", "WORKING"), provider: OFFICIAL_OF_TEST },
      ],
    });
  }

  it("⭐ fast campaign sends all 3 through V in one round; gradual campaign sharing V waits", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario("V"), NOW);
    expect(world.envios).toEqual(["conv:rui:V", "conv:rui2:V", "conv:rui3:V"]);
    expect(r.detalhe).toContain("camp-g:canal:sem_numero_livre");
  });

  it("control: with another linked number free, gradual sends in the same round", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario("X"), NOW);
    expect(world.envios).toEqual(["conv:rui:V", "conv:rui2:V", "conv:rui3:V", "conv:gil:X"]);
    expect(r.enviadas).toBe(4);
  });
});

describe("round: text campaigns in bubbles (#3329)", () => {
  beforeEach(() => {
    world.knobs = { ...PACING_DEFAULTS, throttleMs: 0, jitterMaxMs: 0 };
  });

  function scenario(divide: boolean, numberLimit: number | null) {
    return fakeAdmin({
      campaigns: [
        { ...campaign("camp-a", "principal", "2026-10-20T11:00:00.000Z"), message_body: "A\n\nB\n\nC", split_messages: divide },
      ],
      campaign_recipients: [pending("r-a", "camp-a", "ana")],
      campaign_channel_sessions: [],
      channel_sessions: [{ ...channel("principal", "WORKING"), daily_message_limit: numberLimit }],
    });
  }

  it("⭐ enabled: three ordered bubbles, each counted in the number ledger", async () => {
    const r = await rodarUmaRodadaDeCampanha(scenario(true, null), NOW);
    expect(world.corpos).toEqual(["A", "B", "C"]);
    expect(world.ledger.get("principal")).toHaveLength(3);
    expect(r.enviadas).toBe(1);
  });

  it("⭐ each bubble enters the ledger at send time: next-send throttle counts from the last", async () => {


    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(NOW);
    try {
      world.knobs = { ...PACING_DEFAULTS, throttleMs: 30, jitterMaxMs: 0 };
      const run = rodarUmaRodadaDeCampanha(scenario(true, null), NOW);
      await vi.advanceTimersByTimeAsync(0);
      expect(world.ledger.get("principal")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(29);
      expect(world.ledger.get("principal")).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(world.ledger.get("principal")).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(29);
      expect(world.ledger.get("principal")).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      await run;
      const ledger = (world.ledger.get("principal") ?? []).map((d) => d.getTime() - NOW.getTime());
      expect(ledger).toHaveLength(3);
      expect(ledger[0]).toBe(0);
      expect(ledger[1]).toBeGreaterThanOrEqual(30);
      expect(ledger[2]! - ledger[1]!).toBeGreaterThanOrEqual(30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("disabled: one bubble containing the full text", async () => {
    await rodarUmaRodadaDeCampanha(scenario(false, null), NOW);
    expect(world.corpos).toEqual(["A\n\nB\n\nC"]);
    expect(world.ledger.get("principal")).toHaveLength(1);
  });

  it("⭐ number limit covers all 3 bubbles: with capacity for 2, does not start", async () => {
    world.ledger.set("principal", [new Date(NOW.getTime() - 3_600_000), new Date(NOW.getTime() - 3_000_000), new Date(NOW.getTime() - 2_000_000)]);
    const r = await rodarUmaRodadaDeCampanha(scenario(true, 5), NOW);
    expect(world.corpos).toEqual([]);
    expect(r.detalhe).toContain("camp-a:canal:sem_numero_livre");
  });

  it("control: with capacity for 3, all send and the number reaches its limit", async () => {
    world.ledger.set("principal", [new Date(NOW.getTime() - 3_600_000), new Date(NOW.getTime() - 3_000_000)]);
    await rodarUmaRodadaDeCampanha(scenario(true, 5), NOW);
    expect(world.corpos).toEqual(["A", "B", "C"]);
    expect(world.ledger.get("principal")).toHaveLength(5);
  });
});
