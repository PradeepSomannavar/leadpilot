import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/v1/cron/agenda-google-sync/route";
import { createAdminClient } from "@/lib/supabase/admin";
import { refreshCatalog, syncCalendar } from "@/lib/calendar/google/calendar-executor";
import { reconcileAppointment, tokenForConnection } from "@/lib/calendar/google/sync-executor";
import { audit } from "@/lib/audit";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_CRON_SECRET: "cron" } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/calendar/google/calendar-executor", () => ({
  refreshCatalog: vi.fn(),
  syncCalendar: vi.fn(),
}));
vi.mock("@/lib/calendar/google/sync-executor", () => ({
  reconcileAppointment: vi.fn(),
  tokenForConnection: vi.fn(),
}));
vi.mock("@/lib/calendar/google/membros", () => ({
  onlyFromActiveMembers: vi.fn(async (dbLocal, rows) => rows),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

type Row = {
  id: string;
  external_calendar_id: string;
  counts_for_conflicts: boolean;
  is_destination: boolean;
  sync_next_attempt_at: string;
  last_sync_at: string | null;
  sync_error?: string | null;
};

const connection = {
  id: "10000000-0000-4000-8000-000000000001",
  organization_id: "10000000-0000-4000-8000-000000000002",
  user_id: "owner",
  calendar_selection_revision: "1",
};

let rowsLocal: Row[];
let linked: boolean;

function calendar(
  id: string,
  extra: Partial<Row> = {},
): Row {
  return {
    id,
    external_calendar_id: id,
    counts_for_conflicts: true,
    is_destination: false,
    sync_next_attempt_at: "2000-01-01T00:00:00Z",
    last_sync_at: null,
    ...extra,
  };
}


function roundOf5(): Row[] {
  return [
    calendar("bloqueio-1"),
    calendar("bloqueio-2"),
    calendar("bloqueio-3"),
    calendar("bloqueio-4"),
    calendar("destino", { is_destination: true }),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  linked = true;
  rowsLocal = roundOf5();
  vi.mocked(syncCalendar).mockResolvedValue("complete");
  const db = {
    from: (table: string) => {
      let projection = "";
      let patch: Record<string, unknown> | null = null;
      const filters: Record<string, unknown> = {};
      const execute = () => {
        if (patch && table === "calendar_connection_calendars") {
          const row = rowsLocal.find((l) => l.id === filters.id);
          if (row) Object.assign(row, patch);
          return { data: null, error: null };
        }
        if (patch) return { data: null, error: null };
        if (table === "calendar_connections") return { data: [connection], error: null };
        if (table === "calendar_google_reconcilable_appointments")
          return { data: linked ? [{ id: "vinculo" }] : [], error: null };
        if (projection === "catalog_checked_at")
          return { data: [{ catalog_checked_at: new Date().toISOString() }], error: null };
        if (projection.startsWith("id,external_calendar_id"))
          return {
            data: rowsLocal.filter((l) => Date.parse(l.sync_next_attempt_at) <= Date.now()),
            error: null,
          };
        return { data: [], error: null };
      };
      const q = {
        select: (s: string) => {
          projection = s;
          return q;
        },
        eq: (key: string, v: unknown) => {
          filters[key] = v;
          return q;
        },
        lte: () => q,
        order: () => q,
        update: (p: Record<string, unknown>) => {
          patch = p;
          return q;
        },
        limit: async () => execute(),
        then: (resolves: (value: unknown) => void) => resolves(execute()),
      };
      return q;
    },
  };
  vi.mocked(createAdminClient).mockReturnValue(db as never);
});

const run = async () => {
  const req = new NextRequest("http://local/cron", {
    headers: { authorization: "Bearer cron" },
  });
  return GET(req);
};

it("every agenda that the round read gets its own last_sync_at — including those that only block", async () => {
  expect((await run()).status).toBe(200);
  expect(refreshCatalog).not.toHaveBeenCalled();
  expect(syncCalendar).toHaveBeenCalledTimes(5);


  expect(rowsLocal.filter((l) => l.last_sync_at === null).map((l) => l.id)).toEqual([]);
  expect(rowsLocal.filter((l) => l.is_destination).map((l) => l.id)).toEqual(["destino"]);
  expect(rowsLocal.every((l) => typeof l.last_sync_at === "string")).toBe(true);
});

it("agenda that the round did not read (neither source nor destination, no link) does not receive a stamp", async () => {
  rowsLocal = [calendar("ociosa", { counts_for_conflicts: false, is_destination: false })];
  linked = false;
  expect((await run()).status).toBe(200);
  expect(syncCalendar).not.toHaveBeenCalled();
  expect(rowsLocal[0]!.last_sync_at).toBeNull();

  expect(Date.parse(String(rowsLocal[0]!.sync_next_attempt_at))).toBeGreaterThan(Date.now());
});

it("busy does not stamp: the round did not read this agenda", async () => {
  vi.mocked(syncCalendar).mockResolvedValue("busy");
  expect((await run()).status).toBe(200);
  expect(rowsLocal.filter((l) => l.last_sync_at !== null)).toEqual([]);
});

it("failed does not stamp: whoever did not finish is the sync_error of the line itself that counts", async () => {
  vi.mocked(syncCalendar).mockResolvedValue("failed");
  expect((await run()).status).toBe(200);
  expect(rowsLocal.filter((l) => l.last_sync_at !== null)).toEqual([]);
});

it("partial stamp: reading has advanced a cycle checkpoint", async () => {
  vi.mocked(syncCalendar).mockResolvedValue("partial");
  expect((await run()).status).toBe(200);
  expect(rowsLocal.filter((l) => l.last_sync_at === null).map((l) => l.id)).toEqual([]);
});

it("only updates the last sync after saving the linked appointment page", async () => {
  const { syncCalendar: runSync } =
    await vi.importActual<{ syncCalendar: typeof syncCalendar }>(
      "@/lib/calendar/google/calendar-executor",
    );
  const previous = "2026-09-01T00:00:00Z";
  const calendarLocal = {
    id: "10000000-0000-4000-8000-000000000003",
    organization_id: connection.organization_id,
    connection_id: connection.id,
    external_calendar_id: "agenda-google",
    time_zone: "America/Sao_Paulo",
    claim: { token: "10000000-0000-4000-8000-000000000004", epoch: "1", lease_until: previous },
    sync_cursor: {
      generation: "10000000-0000-4000-8000-000000000005",
      mode: "full",
      base_sync_token: null,
      page_token: null,
      window_start: previous,
      window_end: "2026-12-01T00:00:00Z",
    },
  };
  rowsLocal = [calendar(calendarLocal.id, {
    external_calendar_id: calendarLocal.external_calendar_id,
    last_sync_at: previous,
  })];
  const linkedLocal = {
    select: () => linkedLocal,
    eq: () => linkedLocal,
    in: async () => ({ data: [{ id: "compromisso", google_event_id: "evento" }], error: null }),
  };
  const databaseOfPage = {
    from: () => linkedLocal,
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "fn_google_calendar_page_batch")
        return { data: { ...calendarLocal, sync_cursor: null }, error: null };
      return { data: args.p_action === "claim" ? calendarLocal : true, error: null };
    }),
  };
  const transport = vi.fn(async () => Response.json({
    items: [{ id: "evento" }],
    nextSyncToken: "proxima-leitura",
  }));
  vi.mocked(tokenForConnection).mockResolvedValue("token-sintetico");
  vi.mocked(reconcileAppointment).mockResolvedValueOnce("busy").mockResolvedValueOnce("processed");
  vi.mocked(syncCalendar).mockImplementation((dbLocal, org, id) =>
    runSync(databaseOfPage as never, org, id, transport),
  );

  expect((await run()).status).toBe(200);
  expect(reconcileAppointment).toHaveBeenCalledTimes(1);
  expect(databaseOfPage.rpc.mock.calls.map(([name, args]) => args.p_action ?? name))
    .toEqual(["claim", "renew", "release"]);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ metadata: { direcao: "volta", calendarios: 1 } }));
  expect(rowsLocal[0]!.last_sync_at).toBe(previous);

  expect((await run()).status).toBe(200);
  expect(reconcileAppointment).toHaveBeenCalledTimes(2);
  expect(databaseOfPage.rpc).toHaveBeenCalledWith("fn_google_calendar_page_batch", expect.anything());
  expect(Date.parse(rowsLocal[0]!.last_sync_at!)).toBeGreaterThan(Date.parse(previous));
});
