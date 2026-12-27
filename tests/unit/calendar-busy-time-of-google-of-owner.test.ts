import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

const { organizationAvailableSlots: timesFreeOfOrg } = await import("@/lib/calendar/query");

const TZ = "America/Sao_Paulo";
const ORG = "org-1";
const OWNER = "dono-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";


const OF = new Date("2026-09-17T00:00:00.000Z");
const UNTIL = new Date("2026-09-17T00:30:00.000Z");
const NOW = new Date("2026-09-16T12:00:00.000Z");


const EVENT = { de: "2026-09-16T23:30:00.000Z", ate: "2026-09-17T00:30:00.000Z" };

interface Row {
  [column: string]: unknown;
}

const valueOfColumn = (row: Row, column: string): unknown =>
  column.split(".").reduce<unknown>((acc, part) => (acc as Row | undefined)?.[part], row);

type Filter = (row: Row) => boolean;

function customerFalse(tables: Record<string, Row[]>, veConnection: boolean): SupabaseClient {
  const escondidas = new Set(veConnection ? [] : ["calendar_connections", "calendar_selected_external_events"]);
  function ofTable(table: string) {
    const filters: Filter[] = [];
    const rows = () =>
      (escondidas.has(table) ? [] : (tables[table] ?? [])).filter((l) => filters.every((f) => f(l)));
    const compares = (column: string, value: unknown, ok: (a: string, b: string) => boolean) => {
      filters.push((l) => ok(String(valueOfColumn(l, column)), String(value)));
      return api;
    };
    const api = {
      select: () => api,
      eq: (column: string, value: unknown) => {
        filters.push((l) => valueOfColumn(l, column) === value);
        return api;
      },
      gte: (column: string, value: unknown) => compares(column, value, (a, b) => a >= b),
      lte: (column: string, value: unknown) => compares(column, value, (a, b) => a <= b),
      lt: (column: string, value: unknown) => compares(column, value, (a, b) => a < b),
      gt: (column: string, value: unknown) => compares(column, value, (a, b) => a > b),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (resolves: (v: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(resolves),
    };
    return api;
  }

  async function rpc(fn: string, args: { p_org: string; p_owner: string; p_de: string; p_ate: string }) {
    if (fn === "fn_calendar_owner_google_busy_time") {
      const occupy = (tables.calendar_selected_external_events ?? []).filter(
        (l) =>
          l.organization_id === args.p_org &&
          valueOfColumn(l, "calendar_connections.user_id") === args.p_owner &&
          String(l.starts_at) < args.p_ate &&
          String(l.ends_at) > args.p_de,
      );
      return {
        data: occupy.map((l) => ({
          starts_at: l.starts_at,
          ends_at: l.ends_at,
          transparency: l.transparency,
          status: l.status,
          connection_status: valueOfColumn(l, "calendar_connections.status"),
        })),
        error: null,
      };
    }
    if (fn === "fn_calendar_owner_google_connections") {
      const ofOwner = (tables.calendar_connections ?? []).filter(
        (l) => l.organization_id === args.p_org && l.user_id === args.p_owner,
      );
      return { data: ofOwner.map((l) => ({ status: l.status, last_sync_at: l.last_sync_at })), error: null };
    }
    if (fn === "fn_google_coverage") return { data: false, error: null };
    throw new Error(`[dublê] rpc não prevista: ${fn}`);
  }

  return { from: (table: string) => ofTable(table), rpc } as unknown as SupabaseClient;
}


function tables(withGoogle: boolean): Record<string, Row[]> {
  const connection = {
    organization_id: ORG,
    user_id: OWNER,
    status: "connected",
    last_sync_at: "2026-09-16T11:00:00.000Z",
  };
  const event = {
    organization_id: ORG,
    starts_at: EVENT.de,
    ends_at: EVENT.ate,
    transparency: "opaque",
    status: "confirmed",


    calendar_connections: { user_id: OWNER, status: "connected" },
  };

  return {
    calendar_event_types: [
      {
        id: TYPE_ID,
        organization_id: ORG,
        name: "Consultation",
        is_active: true,
        duration_minutes: 30,
        buffer_before_minutes: 0,
        buffer_after_minutes: 0,
        minimum_notice_minutes: 0,
        slot_interval_minutes: 30,
        booking_window_days: 365,
        default_owner_user_id: OWNER,
      },
    ],

    attendant_availability: [
      {
        organization_id: ORG,
        user_id: OWNER,
        schedule: {
          timezone: TZ,
          windows: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "09:00", end: "23:00" })),
        },
      },
    ],
    calendar_availability_exceptions: [],
    calendar_appointments: [],
    calendar_connections: [connection],
    calendar_selected_external_events: withGoogle ? [event] : [],
  };
}

describe("the owner's Google occupation bars the marking of those who do not see the connection", () => {
  it("Attendant (RLS hides the connection): the owner's Google appointment refuses the appointment", async () => {

    const result = await timesFreeOfOrg(customerFalse(tables(true), false), ORG, {
      eventTypeId: TYPE_ID,
      ownerUserId: OWNER,
      de: OF,
      ate: UNTIL,
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.slots.map((s) => s.inicio.toISOString())).toEqual([
      "2026-09-17T00:30:00.000Z",
    ]);
  });

  it("the owner querying receives the SAME answer — the occupation does not depend on who asks", async () => {
    const result = await timesFreeOfOrg(customerFalse(tables(true), true), ORG, {
      eventTypeId: TYPE_ID,
      ownerUserId: OWNER,
      de: OF,
      ate: UNTIL,
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;


    expect(result.slots.map((s) => s.inicio.toISOString())).toEqual([
      "2026-09-17T00:30:00.000Z",
    ]);
  });

  it("control: no obligation on Google the 21:00 time slot is offered", async () => {
    const result = await timesFreeOfOrg(customerFalse(tables(false), false), ORG, {
      eventTypeId: TYPE_ID,
      ownerUserId: OWNER,
      de: OF,
      ate: UNTIL,
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });
  it("reading the CONNECTIONS also comes from the function: the Attendant sees the owner's diary that has never been read", async () => {
    const t = tables(false);
    const [connection] = t.calendar_connections ?? [];
    expect(connection, "o cenário precisa de uma conexão do dono").toBeDefined();
    t.calendar_connections = [{ ...connection, last_sync_at: null }];
    const result = await timesFreeOfOrg(customerFalse(t, false), ORG, {
      eventTypeId: TYPE_ID,
      ownerUserId: OWNER,
      de: OF,
      ate: UNTIL,
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.agendaExternaNuncaLida).toBe(true);
  });
});
