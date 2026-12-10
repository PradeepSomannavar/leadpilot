import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "cron" } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/calendar/google/calendar-executor", () => ({
  refreshCatalog: vi.fn(),
  syncCalendar: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/calendar/google/members", () => ({
  onlyFromActiveMembers: vi.fn(async (db, rows) => rows),
}));

import { GET } from "@/app/api/v1/cron/agenda-google-sync/route";
import { syncCalendar } from "@/lib/calendar/google/calendar-executor";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  roundWindow,
  CONNECTION_BATCH_SIZE,
} from "@/lib/calendar/google/connections-round-robin";

type Connection = { id: string; organization_id: string; user_id: string };

type Calendar = {
  id: string;
  external_calendar_id: string;
  counts_for_conflicts: boolean;
  is_destination: boolean;
  sync_next_attempt_at: string;
};

type Call = {
  tabela: string;
  tipo: "select" | "update";
  colunas: string;
  opcoes?: { count?: string; head?: boolean };
  ordem?: string;
  range?: [number, number];
  limite?: number;
  patch?: Record<string, unknown>;
};

const START = new Date("2026-10-29T12:00:00.000Z").getTime();


function connections(total: number): Connection[] {
  return Array.from({ length: total }, (_, i) => ({
    id: `conn-${String(i).padStart(3, "0")}`,
    organization_id: `org-${i}`,
    user_id: `user-${i}`,
  }));
}

function calendar(connectionId: string): Calendar {
  return {
    id: `${connectionId}-agenda`,
    external_calendar_id: `${connectionId}-agenda`,
    counts_for_conflicts: true,
    is_destination: false,
    sync_next_attempt_at: "2000-01-01T00:00:00.000Z",
  };
}

function dbFalse(program: {
  conexoes: Connection[];

  totalInformado?: number | null;

  agendasDevidas?: (connectionId: string) => Calendar[];
}) {
  const calls: Call[] = [];
  const pages: string[][] = [];
  const writesInConnection: Array<{ patch: Record<string, unknown> }> = [];
  const total =
    program.totalInformado === undefined ? program.conexoes.length : program.totalInformado;

  function query(name: string) {
    let type: "select" | "update" = "select";
    let columns = "";
    let options: { count?: string; head?: boolean } | undefined;
    let order: string | undefined;
    let interval: [number, number] | undefined;
    let limit: number | undefined;
    let patch: Record<string, unknown> | undefined;
    const filters: Record<string, unknown> = {};

    const run = () => {
      calls.push({ tabela: name, tipo: type, colunas: columns, opcoes: options, ordem: order, range: interval, limite: limit, patch });

      if (type === "update") {
        if (name === "calendar_connections") writesInConnection.push({ patch: patch ?? {} });
        return { data: null, error: null };
      }

      if (name === "calendar_connections") {
        if (options?.head) return { data: null, count: total, error: null };
        const ordenadas = [...program.conexoes].sort((a, b) => a.id.localeCompare(b.id));
        const start = interval?.[0] ?? 0;
        const last = interval
          ? interval[1]
          : Math.min((limit ?? ordenadas.length) - 1, ordenadas.length - 1);
        const page = ordenadas.slice(start, last + 1);
        pages.push(page.map((c) => c.id));
        return { data: page, count: null, error: null };
      }

      if (name === "calendar_connection_calendars") {
        if (/catalog_checked_at/.test(columns)) {

          return { data: [{ catalog_checked_at: new Date().toISOString() }], error: null };
        }
        return { data: program.agendasDevidas?.(String(filters.connection_id)) ?? [], error: null };
      }

      return { data: [], error: null };
    };

    const b: Record<string, unknown> = {};
    b.select = (columnsRequests: string, optionsRequests?: { count?: string; head?: boolean }) => {
      columns = columnsRequests;
      options = optionsRequests;
      return b;
    };
    b.eq = (column: string, value: unknown) => {
      filters[column] = value;
      return b;
    };
    b.lte = () => b;
    b.is = () => b;
    b.in = () => b;
    b.order = (column: string) => {
      order = column;
      return b;
    };
    b.range = (start: number, end: number) => {
      interval = [start, end];
      return b;
    };
    b.limit = (n: number) => {
      limit = n;
      return b;
    };
    b.update = (values: Record<string, unknown>) => {
      type = "update";
      patch = values;
      return b;
    };
    b.then = (ok?: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
      Promise.resolve(run()).then(ok, error);
    return b;
  }

  return { from: (name: string) => query(name), chamadas: calls, paginas: pages, escritasNaConexao: writesInConnection };
}

async function runLocal(): Promise<number> {
  const req = new NextRequest("http://local/cron", {
    headers: { authorization: "Bearer cron" },
  });
  return (await GET(req)).status;
}

function clockIn(ms: number): void {
  vi.setSystemTime(new Date(ms));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  clockIn(START);
  vi.mocked(syncCalendar).mockResolvedValue("complete");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("round rotation: pure arithmetic", () => {
  it("fits on a single page when there are no more connections than the lot", () => {
    expect(roundWindow(CONNECTION_BATCH_SIZE, new Date(START))).toBeNull();
    expect(roundWindow(1, new Date(START))).toBeNull();
    expect(roundWindow(0, new Date(START))).toBeNull();
  });

  it("UNKNOWN count does not shift: without knowing the total, the shift could go past the end", () => {
    expect(roundWindow(null, new Date(START))).toBeNull();
    expect(roundWindow(undefined, new Date(START))).toBeNull();
    expect(roundWindow(Number.NaN, new Date(START))).toBeNull();
  });

  it("two rounds in a row (one minute) move the window", () => {
    const now = new Date(START);
    const after = new Date(START + 60_000);
    const a = roundWindow(60, now);
    const b = roundWindow(60, after);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(b!.inicio).not.toBe(a!.inicio);
    expect(a!.fim - a!.inicio).toBe(CONNECTION_BATCH_SIZE - 1);
  });

  it.each([26, 37, 50, 60, 100, 101])(
    "with %i connections, `ceil(total/lote)` rounds cover ALL — no one is left out forever",
    (total) => {
      const seen = new Set<number>();
      const rodadas = Math.ceil(total / CONNECTION_BATCH_SIZE);
      for (let r = 0; r < rodadas; r += 1) {
        const window = roundWindow(total, new Date(START + r * 60_000));
        expect(window).not.toBeNull();
        for (let i = window!.inicio; i <= window!.fim; i += 1) seen.add(i);
      }

      expect(seen.size).toBe(total);
    },
  );
});

describe("round rotation: the route, with the lying bench", () => {
  it("50 connections: two rounds in a row read 25 DIFFERENT ones each, and nothing is written", async () => {
    const database = dbFalse({ conexoes: connections(50) });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    expect(await runLocal()).toBe(200);
    clockIn(START + 60_000);
    expect(await runLocal()).toBe(200);

    expect(database.paginas).toHaveLength(2);
    expect(database.paginas[0]).toHaveLength(CONNECTION_BATCH_SIZE);
    expect(database.paginas[1]).toHaveLength(CONNECTION_BATCH_SIZE);
    const first = new Set(database.paginas[0]);
    expect((database.paginas[1] ?? []).filter((id) => first.has(id))).toEqual([]);

    expect(database.escritasNaConexao).toEqual([]);

    const readings = database.chamadas.filter(
      (c) => c.tabela === "calendar_connections" && c.tipo === "select" && !c.opcoes?.head,
    );
    expect(readings.every((c) => c.ordem === "id")).toBe(true);
  });

  it("26 connections: the next page closes the list (the declared risk of rotation)", async () => {
    const database = dbFalse({ conexoes: connections(26) });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    expect(await runLocal()).toBe(200);
    clockIn(START + 60_000);
    expect(await runLocal()).toBe(200);

    const read = new Set(database.paginas.flat());
    expect(read.size).toBe(26);
    expect(database.escritasNaConexao).toEqual([]);
  });

  it("idle round: no writing to calendar_connections, not even with 60 connections", async () => {
    const database = dbFalse({ conexoes: connections(60) });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    for (let r = 0; r < 3; r += 1) {
      clockIn(START + r * 60_000);
      expect(await runLocal()).toBe(200);
    }

    expect(database.escritasNaConexao).toHaveLength(0);
  });

  it("just one connection (fits on the page): reads without shifting and without counting", async () => {
    const database = dbFalse({ conexoes: connections(3) });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    expect(await runLocal()).toBe(200);
    expect(database.paginas).toEqual([["conn-000", "conn-001", "conn-002"]]);
    const page = database.chamadas.find(
      (c) => c.tabela === "calendar_connections" && c.tipo === "select" && !c.opcoes?.head,
    );
    expect(page?.range).toBeUndefined();
    expect(page?.limite).toBe(CONNECTION_BATCH_SIZE);
  });

  it("count that fails cannot reset the round: reads the beginning of the queue", async () => {
    const database = dbFalse({ conexoes: connections(60), totalInformado: null });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    expect(await runLocal()).toBe(200);
    expect(database.paginas[0]).toHaveLength(CONNECTION_BATCH_SIZE);
    expect(database.paginas[0]?.[0]).toBe("conn-000");
  });

  it("true reading CONTINUES writing last_sync_at (not 'never writes')", async () => {
    const database = dbFalse({
      conexoes: connections(1),
      agendasDevidas: (connectionId) => [calendar(connectionId)],
    });
    vi.mocked(createAdminClient).mockReturnValue(database as never);

    expect(await runLocal()).toBe(200);
    expect(database.escritasNaConexao).toHaveLength(1);
    expect(database.escritasNaConexao[0]?.patch).toMatchObject({ last_sync_error: null });
    expect(typeof database.escritasNaConexao[0]?.patch.last_sync_at).toBe("string");
  });

  it("`busy` does not read anything and therefore does not write anything to the connection", async () => {
    const database = dbFalse({
      conexoes: connections(1),
      agendasDevidas: (connectionId) => [calendar(connectionId)],
    });
    vi.mocked(createAdminClient).mockReturnValue(database as never);
    vi.mocked(syncCalendar).mockResolvedValue("busy");

    expect(await runLocal()).toBe(200);
    expect(syncCalendar).toHaveBeenCalledTimes(1);
    expect(database.escritasNaConexao).toEqual([]);
  });

  it("`failed` also doesn't record: the line's sync_error tells what happened", async () => {
    const database = dbFalse({
      conexoes: connections(1),
      agendasDevidas: (connectionId) => [calendar(connectionId)],
    });
    vi.mocked(createAdminClient).mockReturnValue(database as never);
    vi.mocked(syncCalendar).mockResolvedValue("failed");

    expect(await runLocal()).toBe(200);
    expect(database.escritasNaConexao).toEqual([]);
  });
});
