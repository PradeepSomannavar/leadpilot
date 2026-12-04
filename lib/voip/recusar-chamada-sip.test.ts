import { beforeEach, describe, expect, it } from "vitest";

import { END_REASON_RECUSADA, recusarChamadaSip } from "./recusar-chamada-sip";

type Row = Record<string, unknown>;
let table: Row[] = [];

function supabaseOfToy() {
  return {
    from: () => {
      const filters: Array<(l: Row) => boolean> = [];
      let change: Row | null = null;
      const query = {
        update(m: Row) {
          change = m;
          return query;
        },
        select: () => query,
        eq(col: string, v: unknown) {
          filters.push((l) => l[col] === v);
          return query;
        },
        in(col: string, vs: unknown[]) {
          filters.push((l) => vs.includes(l[col]));
          return query;
        },
        async maybeSingle() {
          const target = table.find((l) => filters.every((f) => f(l)));
          return { data: target ? { status: target.status } : null, error: null };
        },
        then(ok: (r: unknown) => unknown) {
          const targetLocal = table.filter((l) => filters.every((f) => f(l)));
          if (change) for (const l of targetLocal) Object.assign(l, change);
          return Promise.resolve({ data: targetLocal.map((l) => ({ id: l.id })), error: null }).then(ok);
        },
      };
      return query;
    },
  } as never;
}

const ORG = "org-a";
const NOW = new Date("2026-11-04T15:00:00.000Z");
const row = (id: string, extra: Row = {}): Row => ({
  id,
  organization_id: ORG,
  provider: "sip",
  direction: "inbound",
  status: "ringing",
  end_reason: null,
  ended_at: null,
  ...extra,
});

beforeEach(() => {
  table = [];
});

describe("Reject SIP calls from the screen", () => {
  it("Ringing calls end as rejected", async () => {
    table = [row("c1")];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("recusada");
    expect(table[0]).toMatchObject({ status: "ended", end_reason: END_REASON_RECUSADA, ended_at: NOW.toISOString() });
  });

  it("starting also counts as ringing", async () => {
    table = [row("c1", { status: "starting" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("recusada");
  });

  it("Already answered calls are not terminated under the conversation", async () => {
    table = [row("c1", { status: "connected" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("ja_atendida");
    expect(table[0]).toMatchObject({ status: "connected", end_reason: null });
  });

  it("Calls already ended by another tab, cron or channel remain untouched and report ended", async () => {
    table = [row("c1", { status: "ended", end_reason: "timeout" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("ja_encerrada");
    expect(table[0]).toMatchObject({ end_reason: "timeout" });
  });

  it("Other-organization rows remain untouched", async () => {
    table = [row("c1", { organization_id: "org-b" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("nao_encontrada");
    expect(table[0]).toMatchObject({ status: "ringing" });
  });

  it("OUTBOUND calls cannot be rejected through this path", async () => {
    table = [row("c1", { direction: "outbound", status: "starting" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("nao_encontrada");
    expect(table[0]).toMatchObject({ status: "starting" });
  });

  it("WaCalls rows are not ended through this path", async () => {
    table = [row("c1", { provider: "wacalls" })];
    expect(await recusarChamadaSip(supabaseOfToy(), ORG, "c1", NOW)).toBe("nao_encontrada");
    expect(table[0]).toMatchObject({ status: "ringing" });
  });
});
