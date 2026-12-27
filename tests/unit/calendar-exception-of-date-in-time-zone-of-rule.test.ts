import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { organizationAvailableSlots, type AvailabilityQueryResult } from "@/lib/calendar/query";


const TZ = "America/Sao_Paulo";
const ORG = "org-1";
const OWNER = "dono-1";
const TYPE_ID = "11111111-1111-4111-8111-111111111111";

const OF = new Date("2026-09-17T00:00:00.000Z");
const UNTIL = new Date("2026-09-17T00:30:00.000Z");

const NOW = new Date("2026-09-16T12:00:00.000Z");

const DAY_BLOCKED = "2026-09-16";
const DAY_NEXT = "2026-09-17";

const WINDOW = [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "09:00", end: "23:00" }));

interface Row {
  [column: string]: unknown;
}

type Filter = (row: Row) => boolean;

function customerFalse(tables: Record<string, Row[]>): SupabaseClient {
  function ofTable(table: string) {
    const filters: Filter[] = [];
    const rows = () => (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
    const compares = (column: string, value: unknown, ok: (a: string, b: string) => boolean) => {
      filters.push((l) => ok(String(l[column]), String(value)));
      return api;
    };
    const api = {
      select: () => api,
      eq: (column: string, value: unknown) => {
        filters.push((l) => l[column] === value);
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

  return {
    from: (table: string) => ofTable(table),
    rpc: async (fn: string) => {
      if (fn === "fn_google_coverage") return { data: false, error: null };
      if (fn === "fn_calendar_owner_google_busy_time" || fn === "fn_calendar_owner_google_connections") {
        return { data: [], error: null };
      }
      throw new Error(`[duble] rpc não prevista: ${fn}`);
    },
  } as unknown as SupabaseClient;
}


function tables(exceptionIn: string | null): Record<string, Row[]> {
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
      { organization_id: ORG, user_id: OWNER, schedule: { timezone: TZ, windows: WINDOW } },
    ],
    calendar_availability_exceptions:
      exceptionIn === null
        ? []
        : [
            {
              organization_id: ORG,
              user_id: OWNER,
              exception_date: exceptionIn,
              is_unavailable: true,
              start_minute: 0,
              end_minute: 1440,
            },
          ],
    calendar_appointments: [],
    calendar_connections: [],
    calendar_selected_external_events: [],
  };
}

function query(exceptionIn: string | null) {
  return organizationAvailableSlots(customerFalse(tables(exceptionIn)), ORG, {
    eventTypeId: TYPE_ID,
    ownerUserId: OWNER,
    de: OF,
    ate: UNTIL,
    agora: NOW,
  });
}

function requireOk(result: AvailabilityQueryResult) {
  if (!result.ok) {
    throw new Error(`a coleta recusou: ${result.codigo} — ${result.motivoParaOperador}`);
  }
  return result;
}

describe("the double filters what it says it filters", () => {
  it("the UTC range (17..17) DOES NOT reach the exception of the 16th", async () => {
    const client = customerFalse(tables(DAY_BLOCKED));
    const rangeUtc = await client
      .from("calendar_availability_exceptions")
      .select("exception_date")
      .gte("exception_date", DAY_NEXT)
      .lte("exception_date", DAY_NEXT);
    expect((rangeUtc as unknown as { data: Row[] }).data).toEqual([]);

    const rangeWide = await client
      .from("calendar_availability_exceptions")
      .select("exception_date")
      .gte("exception_date", "2026-09-15")
      .lte("exception_date", DAY_NEXT);
    expect((rangeWide as unknown as { data: Row[] }).data).toHaveLength(1);
  });
});

describe("date exception is fetched from the local day of the rule", () => {
  it("full day blocked refuses 21:00 time (00:00Z of the next day)", async () => {
    const result = requireOk(await query(DAY_BLOCKED));



    expect(result.slots).toEqual([]);
  });

  it("control: the NEXT day exception does not overturn the 9:00 pm time", async () => {
    const result = requireOk(await query(DAY_NEXT));


    expect(result.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });

  it("without exception, the 9:00 pm time slot is offered", async () => {
    const result = requireOk(await query(null));

    expect(result.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });
});
