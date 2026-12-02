import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { reconcileSessions } from "@/lib/agent-engine/edge/crm/session-reconciler";
import { sincronizarAvisoDoAgendador } from "@/lib/channels/aviso-do-agendador";

const logFake = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const cfg = {
  wahaBaseUrl: "http://waha.local",
  wahaApiKey: "chave",
  intervalMs: 1,
  redriveMinAgeMs: 0,
  redriveBatchSize: 10,
  redriveSpacingMs: 0,
} as never;

function poolFalse(initial: { id: string; status: string }[]) {
  const rows = initial.map((l) => ({ ...l }));
  const instructions: string[] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    instructions.push(sql);
    if (/select cs\.id, cs\.status/i.test(sql)) return { rows: rows.map((l) => ({ ...l })) };
    if (/update channel_sessions/i.test(sql)) {
      const [, newValue] = params as [string, string];


      const hasLock = /status is distinct from \$2/i.test(sql);
      const target = hasLock ? rows.filter((l) => l.status !== newValue) : rows;
      for (const l of target) l.status = newValue;
      return { rows: target.map((l) => ({ id: l.id, status: l.status })) };
    }
    return { rows: [] };
  });
  return { query, instrucoes: instructions, linhas: rows };
}

function wahaResponde(sessions: Array<{ name: string; status: string }>) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(JSON.stringify(sessions), { status: 200 }));
}

const writesOfSession = (instructions: string[]) =>
  instructions.filter((sql) => /update channel_sessions/i.test(sql));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("channel_sessions: mirror equal to WAHA does not generate instruction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("mirror ALREADY equal: no UPDATE issued (before: 1 instruction per tick, 0 lines)", async () => {
    wahaResponde([{ name: "s-1", status: "WORKING" }]);
    const database = poolFalse([{ id: "cs-1", status: "WORKING" }]);

    const fixed = await reconcileSessions(database as unknown as pg.Pool, cfg, logFake as never);

    expect(fixed).toBe(0);
    expect(writesOfSession(database.instrucoes)).toEqual([]);

    expect(database.instrucoes.some((sql) => /select cs\.id, cs\.status/i.test(sql))).toBe(true);
  });

  it("divergent mirror: exactly ONE writing, and the mirror accompanies the WAHA", async () => {
    wahaResponde([{ name: "s-1", status: "WORKING" }]);
    const database = poolFalse([{ id: "cs-1", status: "STARTING" }]);

    const fixed = await reconcileSessions(database as unknown as pg.Pool, cfg, logFake as never);

    expect(fixed).toBe(1);
    expect(writesOfSession(database.instrucoes)).toHaveLength(1);
    expect(database.linhas[0]?.status).toBe("WORKING");
  });

  it("the race lock is on `where`: whoever changed the line between reading and writing is not overwritten", async () => {
    wahaResponde([{ name: "s-1", status: "WORKING" }]);
    const database = poolFalse([{ id: "cs-1", status: "STARTING" }]);
    const queryOriginal = database.query.getMockImplementation()!;
    database.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/update channel_sessions/i.test(sql)) database.linhas[0]!.status = "WORKING";
      return queryOriginal(sql, params);
    });

    const fixed = await reconcileSessions(database as unknown as pg.Pool, cfg, logFake as never);

    const write = writesOfSession(database.instrucoes)[0] ?? "";
    expect(write).toMatch(/status is distinct from \$2/i);
    expect(fixed).toBe(0);
  });

  it("STOPPED session is resumed and the mirror becomes STARTING (a write, as before)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ name: "s-1", status: "STOPPED" }]), { status: 200 }),
      )

      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const database = poolFalse([{ id: "cs-1", status: "STOPPED" }]);

    const fixed = await reconcileSessions(database as unknown as pg.Pool, cfg, logFake as never);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(writesOfSession(database.instrucoes)).toHaveLength(1);
    expect(database.linhas[0]?.status).toBe("STARTING");
    expect(fixed).toBe(1);
  });
});

function centralFalse(open: number) {
  const writes: Array<{ tipo: "insert" | "update"; valor: unknown }> = [];
  const readings: string[] = [];

  function table(name: string) {
    let type: "select" | "insert" | "update" = "select";
    let value: unknown = null;
    const b: Record<string, unknown> = {};
    b.select = (columns: string) => {
      readings.push(`${name}:${columns}`);
      return b;
    };
    b.eq = () => b;
    b.limit = () => b;
    b.insert = (v: unknown) => {
      type = "insert";
      value = v;
      return b;
    };
    b.update = (v: unknown) => {
      type = "update";
      value = v;
      return b;
    };
    b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) => {
      if (type !== "select") writes.push({ tipo: type, valor: value });
      const data =
        name === "agent_inbox_items"
          ? Array.from({ length: open }, (_, i) => ({ id: `aviso-${i}`, organization_id: `org-${i}` }))
          : [{ id: "org-1" }];
      return Promise.resolve({ data, error: null }).then(ok, error);
    };
    return b;
  }

  return { from: (name: string) => table(name), escritas: writes, leituras: readings };
}

describe("agent_inbox_items: healthy beat with empty Center does not write", () => {
  beforeEach(() => vi.clearAllMocks());

  it("EMPTY box: no writing (before: 1 PATCH per minute, 0 lines)", async () => {
    const db = centralFalse(0);

    await sincronizarAvisoDoAgendador(db as never, { estado: "saudavel" }, logFake as never);

    expect(db.escritas).toEqual([]);

    expect(db.leituras.some((l) => l.startsWith("agent_inbox_items:id"))).toBe(true);
  });

  it("with OPEN warning: exactly one update, resolving (the feedback loop continues)", async () => {
    const db = centralFalse(1);

    await sincronizarAvisoDoAgendador(db as never, { estado: "saudavel" }, logFake as never);

    expect(db.escritas).toHaveLength(1);
    expect(db.escritas[0]).toMatchObject({ tipo: "update", valor: { status: "resolved" } });
  });

  it("Central reading that fails does not drop the beat: just warn (best-effort)", async () => {
    const db = {
      from: () => {
        const b: Record<string, unknown> = {};
        b.select = () => b;
        b.eq = () => b;
        b.limit = () => b;
        b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve({ data: null, error: { message: "Central fora" } }).then(ok, error);
        return b;
      },
    };

    await expect(
      sincronizarAvisoDoAgendador(db as never, { estado: "saudavel" }, logFake as never),
    ).resolves.toBeUndefined();
    expect(logFake.warn).toHaveBeenCalled();
  });
});
