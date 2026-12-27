import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

const { organizationAvailableSlots: timesFreeOfOrg } = await import("@/lib/calendar/query");
const { readExternalBusyTimes: readOccupancyExternal } = await import("@/lib/calendar/external-busy-time");

const TZ = "America/Sao_Paulo";
const ORG = "org-1";
const OWNER = "dono-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";

const EVENT_THAT_ATRAVESSA = {
  starts_at: "2026-09-16T02:30:00.000Z",
  ends_at: "2026-09-16T03:30:00.000Z",
};


const CROP = {
  de: "2026-09-16T03:00:00.000Z",
  ate: "2026-09-17T03:00:00.000Z",
};


const SLICE = {
  de: "2026-09-16T03:00:00.000Z",
  ate: "2026-09-16T03:30:00.000Z",
};


const NOW = new Date("2026-09-14T12:00:00.000Z");

interface Row {
  [column: string]: unknown;
}

const valueOfColumn = (row: Row, column: string): unknown =>
  column.split(".").reduce<unknown>((acc, part) => (acc as Row | undefined)?.[part], row);

type Filter = (row: Row) => boolean;

function customerFalse(tables: Record<string, Row[]>): SupabaseClient {
  function ofTable(table: string) {
    const filters: Filter[] = [];
    const rows = () => (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
    const compares = (column: string, value: unknown, ok: (a: string, b: string) => boolean) => {
      filters.push((l) => ok(String(valueOfColumn(l, column)), String(value)));
      return api;
    };
    const api = {
      select: () => api,

      order: () => api,
      eq: (column: string, value: unknown) => {
        filters.push((l) => valueOfColumn(l, column) === value);
        return api;
      },
      neq: (column: string, value: unknown) => {
        filters.push((l) => valueOfColumn(l, column) !== value);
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

  async function rpc(
    fn: string,
    args: { p_org: string; p_owner: string; p_de: string; p_ate: string },
  ) {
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
      return {
        data: ofOwner.map((l) => ({ status: l.status, last_sync_at: l.last_sync_at })),
        error: null,
      };
    }
    if (fn === "fn_google_coverage") return { data: false, error: null };
    throw new Error(`[dublê] rpc não prevista: ${fn}`);
  }

  return { from: (table: string) => ofTable(table), rpc } as unknown as SupabaseClient;
}

interface EventOfGoogle {
  id: string;
  starts_at: string;
  ends_at: string;
  transparency?: string;
  status?: string;
}

function tables(eventsOfGoogle: EventOfGoogle[]): Record<string, Row[]> {
  const connection = {
    organization_id: ORG,
    user_id: OWNER,
    status: "connected",
    last_sync_at: "2026-09-14T11:00:00.000Z",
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
          windows: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "00:00", end: "23:00" })),
        },
      },
    ],
    calendar_availability_exceptions: [],
    calendar_appointments: [],
    calendar_connections: [connection],
    calendar_selected_external_events: eventsOfGoogle.map((event) => ({
      organization_id: ORG,
      transparency: "opaque",
      status: "confirmed",


      calendar_connections: { user_id: OWNER, status: "connected" },
      ...event,
    })),
  };
}

describe("the screen shows — and the engine already refused — the compromise that crosses the limit of the cutout", () => {
  it("the appointment from 23:30 until 00:30 appears on the next day's screen, sliced into the cutout", async () => {
    const reading = await readOccupancyExternal(
      customerFalse(tables([{ id: "ev-1", ...EVENT_THAT_ATRAVESSA }])),
      { organizationId: ORG, de: CROP.de, ate: CROP.ate },
      [OWNER],
    );

    expect(reading.erro).toBeNull();
    expect(reading.blocos).toEqual([
      {
        id: `${OWNER}:${SLICE.de}:${SLICE.ate}`,
        donoId: OWNER,
        iniciaEm: SLICE.de,
        terminaEm: SLICE.ate,
      },
    ]);
  });

  it("the availability engine refuses the 00:00 local slot on the SAME appointment", async () => {
    const result = await timesFreeOfOrg(
      customerFalse(tables([{ id: "ev-1", ...EVENT_THAT_ATRAVESSA }])),
      ORG,
      {
        eventTypeId: TYPE_ID,
        ownerUserId: OWNER,
        de: new Date("2026-09-16T03:00:00.000Z"),
        ate: new Date("2026-09-16T04:00:00.000Z"),
        agora: NOW,
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const offered = result.slots.map((s) => s.inicio.toISOString());

    expect(offered).not.toContain("2026-09-16T03:00:00.000Z");

    expect(offered).toContain("2026-09-16T03:30:00.000Z");
  });

  it("STRICT limit: appointment that ends at the beginning of the cut does not occupy, and transparent/cancelled do not become a block", async () => {
    const reading = await readOccupancyExternal(
      customerFalse(
        tables([

          {
            id: "ev-antes",
            starts_at: "2026-09-16T01:30:00.000Z",
            ends_at: "2026-09-16T03:00:00.000Z",
          },

          {
            id: "ev-transparente",
            starts_at: "2026-09-16T02:30:00.000Z",
            ends_at: "2026-09-16T03:30:00.000Z",
            transparency: "transparent",
          },

          {
            id: "ev-cancelado",
            starts_at: "2026-09-16T02:30:00.000Z",
            ends_at: "2026-09-16T03:30:00.000Z",
            status: "cancelled",
          },
        ]),
      ),
      { organizationId: ORG, de: CROP.de, ate: CROP.ate },
      [OWNER],
    );

    expect(reading.blocos).toEqual([]);
  });

  it("CONTROL: commitment that starts AFTER clipping continues outside", async () => {
    const reading = await readOccupancyExternal(
      customerFalse(
        tables([
          {
            id: "ev-depois",
            starts_at: "2026-09-17T04:00:00.000Z",
            ends_at: "2026-09-17T05:00:00.000Z",
          },
        ]),
      ),
      { organizationId: ORG, de: CROP.de, ate: CROP.ate },
      [OWNER],
    );

    expect(reading.erro).toBeNull();
    expect(reading.blocos).toEqual([]);
  });

  it("CONTROL: the commitment ENTIRELY within the cutout comes out with the RAW moments", async () => {
    const reading = await readOccupancyExternal(
      customerFalse(
        tables([
          {
            id: "ev-dentro",
            starts_at: "2026-09-16T15:00:00.000Z",
            ends_at: "2026-09-16T16:00:00.000Z",
          },
        ]),
      ),
      { organizationId: ORG, de: CROP.de, ate: CROP.ate },
      [OWNER],
    );

    expect(reading.erro).toBeNull();
    expect(reading.blocos).toEqual([
      {
        id: `${OWNER}:2026-09-16T15:00:00.000Z:2026-09-16T16:00:00.000Z`,
        donoId: OWNER,
        iniciaEm: "2026-09-16T15:00:00.000Z",
        terminaEm: "2026-09-16T16:00:00.000Z",
      },
    ]);
  });






});
