import { beforeEach, describe, expect, it, vi } from "vitest";
import { syncCalendar } from "@/lib/agenda/google/calendar-executor";
import { reconcileAppointment, tokenForConnection } from "@/lib/agenda/google/sync-executor";
import { idDeEventoDoGoogle } from "@/lib/agenda/google/escrita";
vi.mock("@/lib/agenda/google/sync-executor", () => ({
  reconcileAppointment: vi.fn(),
  tokenForConnection: vi.fn(),
}));
const org = "aaaaaaaa-0000-4000-8000-000000000001",
  id = "aaaaaaaa-0000-4000-8000-000000000002",
  connection = "aaaaaaaa-0000-4000-8000-000000000003";
const claim = {
  token: "aaaaaaaa-0000-4000-8000-000000000004",
  epoch: "7",
  lease_until: "2026-09-07T00:00:00Z",
};
const cursor = {
  generation: "aaaaaaaa-0000-4000-8000-000000000005",
  mode: "full",
  base_sync_token: null,
  page_token: null,
  window_start: "2026-09-01T00:00:00Z",
  window_end: "2026-12-01T00:00:00Z",
};
const event = {
  id: "third-party",
  iCalUID: "third@google.com",
  summary: "Privado",
  start: { dateTime: "2026-09-02T14:00:00-03:00" },
  end: { dateTime: "2026-09-02T15:00:00-03:00" },
};
let snapshot: Record<string, unknown>,
  actions: Array<{ action: string; args: Record<string, unknown> }>,
  batches: Array<Record<string, unknown>>,
  queriesOfBond: number[],
  linked: { id: string; google_event_id: string } | null,
  transport: ReturnType<typeof vi.fn<typeof fetch>>;
function db() {
  return {
    rpc: async (name: string, p: Record<string, unknown>) => {
      if (name === "fn_google_calendar_page_batch") {
        const args = p.p_args as Record<string, unknown>;
        batches.push(args);
        return {
          data: {
            ...snapshot,
            sync_cursor: args.next_page_token ? { ...cursor, page_token: "next" } : null,
          },
          error: null,
        };
      }
      const action = String(p.p_action);
      actions.push({ action, args: p.p_args as Record<string, unknown> });
      return {
        data:
          action === "claim"
            ? snapshot
            : true,
        error: null,
      };
    },
    from: (table: string) => {
      const c = {
        select: () => c,
        eq: () => c,
        in: async (k: string, ids: string[]) => {
          queriesOfBond.push(ids.length);
          return { data: linked ? [linked] : [], error: null };
        },
        maybeSingle: async () => ({ data: linked, error: null }),
        single: async () => ({
          data: table === "organizations" ? { timezone: "America/Manaus" } : null,
          error: null,
        }),
      };
      return c;
    },
  } as never;
}
beforeEach(() => {
  vi.clearAllMocks();
  snapshot = {
    id,
    organization_id: org,
    connection_id: connection,
    external_calendar_id: "calendar",
    time_zone: "America/Sao_Paulo",
    claim,
    sync_cursor: { ...cursor },
  };
  actions = [];
  batches = [];
  queriesOfBond = [];
  linked = null;
  transport = vi
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ items: [event], nextSyncToken: "new" })));
  vi.mocked(tokenForConnection).mockResolvedValue("token");
  vi.mocked(reconcileAppointment).mockResolvedValue("processed");
});
const item = () => batches[0]?.items && (batches[0].items as unknown[])[0];
describe("paginated reading under original claim", () => {
  it("translates third party without duplicating personal title and only concludes after items", async () => {
    expect(await syncCalendar(db(), org, id, transport)).toBe("complete");
    expect(item()).toMatchObject({
      external_event_id: event.id,
      starts_at: "2026-09-02T17:00:00.000Z",
      title: null,
      transparency: "opaque",
      ical_uid: event.iCalUID,
    });
    expect(actions.map((a) => a.action)).toEqual(["claim", "release"]);
  });
  it("no calendar zone uses organization, including full day", async () => {
    snapshot.time_zone = null;
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [{ ...event, start: { date: "2026-09-02" }, end: { date: "2026-09-03" } }],
          nextSyncToken: "new",
        }),
      ),
    );
    await syncCalendar(db(), org, id, transport);
    expect(item()).toMatchObject({ starts_at: "2026-09-02T04:00:00.000Z" });
  });
  it("linked tuple reconciles before removing duplicate occupancy, same tombstone", async () => {
    linked = { id: "appointment", google_event_id: event.id };
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({ items: [{ id: event.id, status: "cancelled" }], nextSyncToken: "new" }),
      ),
    );
    await syncCalendar(db(), org, id, transport);
    expect(reconcileAppointment).toHaveBeenCalledWith(
      expect.anything(),
      org,
      "appointment",
      expect.objectContaining({
        calendarFence: { id, claim, cursor },
        remote: { id: event.id, status: "cancelled" },
      }),
    );
    expect(batches[0]?.prune_ids).toEqual([event.id]);
  });
  it("prefix without tuple is visible problem, never silence due to anti-echo", async () => {
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({ items: [{ ...event, id: idDeEventoDoGoogle(id) }], nextSyncToken: "new" }),
      ),
    );
    expect(await syncCalendar(db(), org, id, transport)).toBe("failed");
    expect(actions.some((a) => a.action === "error")).toBe(true);
    expect(batches).toHaveLength(0);
  });
  it("third-party cancellation preserves tombstone without schedules", async () => {
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({ items: [{ id: "deleted", status: "cancelled" }], nextSyncToken: "new" }),
      ),
    );
    await syncCalendar(db(), org, id, transport);
    expect(item()).toMatchObject({ external_event_id: "deleted", status: "cancelled" });
  });
  it("410 invalidates cycle with fence and schedules reconstruction without false end", async () => {
    transport.mockResolvedValue(new Response("{}", { status: 410 }));
    expect(await syncCalendar(db(), org, id, transport)).toBe("failed");
    expect(actions.map((a) => a.action)).toEqual(["claim", "reset", "release"]);
    expect(actions[1]!.args).toEqual({ claim, cursor });
  });
  it("series master prevents advance and prune", async () => {
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [{ ...event, recurrence: ["RRULE:FREQ=WEEKLY"] }],
          nextSyncToken: "new",
        }),
      ),
    );
    expect(await syncCalendar(db(), org, id, transport)).toBe("failed");
    expect(item()).toBeUndefined();
    expect(batches).toHaveLength(0);
  });
  it("unavailable cipher does not do HTTP or write cache", async () => {
    vi.mocked(tokenForConnection).mockRejectedValue(new Error("cipher unavailable"));
    expect(await syncCalendar(db(), org, id, transport)).toBe("failed");
    expect(transport).not.toHaveBeenCalled();
    expect(item()).toBeUndefined();
  });
  it("partial empty page does not complete coverage; next page keeps acquisition", async () => {
    transport.mockResolvedValue(new Response(JSON.stringify({ items: [], nextPageToken: "next" })));
    expect(await syncCalendar(db(), org, id, transport)).toBe("partial");
    expect(batches[0]).toEqual({
      claim,
      cursor,
      items: [],
      prune_ids: [],
      next_page_token: "next",
      next_sync_token: null,
    });
  });
  it("incremental does not become full due to empty page", async () => {
    snapshot.sync_cursor = { ...cursor, mode: "incremental", base_sync_token: "original" };
    transport.mockResolvedValue(new Response(JSON.stringify({ items: [], nextSyncToken: "next" })));
    await syncCalendar(db(), org, id, transport);
    expect(String(transport.mock.calls[0]![0])).toContain("syncToken=original");
    expect(String(transport.mock.calls[0]![0])).not.toContain("timeMin");
    expect(batches[0]!.cursor).toEqual(snapshot.sync_cursor);
  });
  it("commitment occupied by another claim prevents page checkpoint", async () => {
    linked = { id: "appointment", google_event_id: event.id };
    vi.mocked(reconcileAppointment).mockResolvedValue("busy");
    expect(await syncCalendar(db(), org, id, transport)).toBe("deferred");
    expect(batches).toHaveLength(0);
    expect(actions.map((a) => a.action)).toEqual(["claim", "renew", "release"]);
  });
  it("all writes carry received claim, without new token recovery", async () => {
    await syncCalendar(db(), org, id, transport);
    for (const action of actions.filter((a) => a.action !== "claim")) {
      expect(action.args.claim).toEqual(claim);
    }
    expect(batches[0]!.cursor).toEqual(cursor);
  });
  it("full page queries links in blocks of up to 50 ids", async () => {
    const items = Array.from({ length: 120 }, (_, i) => ({ ...event, id: `${event.id}-${i}` }));
    transport.mockResolvedValue(new Response(JSON.stringify({ items, nextSyncToken: "new" })));
    expect(await syncCalendar(db(), org, id, transport)).toBe("complete");
    expect(queriesOfBond).toEqual([50, 50, 20]);
    expect(batches[0]!.items).toHaveLength(120);
  });
});
