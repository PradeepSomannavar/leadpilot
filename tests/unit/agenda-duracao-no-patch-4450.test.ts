import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";

const { organizationAvailableSlots: timesFreeOfOrg } = vi.hoisted(() => ({ organizationAvailableSlots: vi.fn() }));

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof import("@/lib/calendar/consulta")>();
  return {
    ...real,
    organizationAvailableSlots: timesFreeOfOrg,


    collectBusyTimes: vi.fn(async () => ({ ok: true, ocupados: [] })),
  };
});

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined), isServiceRoleConfigured: vi.fn(() => true) }));

const { updateAppointmentHandler: changeAppointmentHandler } = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { ApiError } = await import("@/lib/api/types");

const ORG = "aaaaaaaa-2222-4000-8000-00000000000a";
const APPOINTMENT = "ffffffff-2222-4000-8000-00000000000f";
const TYPE = "cccccccc-2222-4000-8000-00000000000c";


const START = "2026-11-12T13:00:00.000Z";
const END_30 = "2026-11-12T13:30:00.000Z";

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "bbbbbbbb-2222-4000-8000-00000000000b", role: "manager" },
  requestId: "req-4450",
} as unknown as HandlerCtx;

let patchRecorded: Record<string, unknown> | null;


function chain(row: Record<string, unknown> | null) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "in", "is", "not", "order", "limit", "gte", "lte", "lt", "gt", "update", "insert", "upsert", "delete"]) {
    c[m] = () => c;
  }
  c.maybeSingle = async () => ({ data: row, error: null });
  c.single = async () => ({ data: row, error: null });
  c.then = (resolves: (v: unknown) => unknown) => resolves({ data: row ? [row] : [], error: null });
  return c;
}

function customerWith(
  about: { tipoDurationMin?: number; duracaoDoBlocoMin?: number; servico?: boolean; occurrence?: string | null } = {},
) {
  const minutesOfBlock = about.duracaoDoBlocoMin ?? 30;
  const row = {
    id: APPOINTMENT,
    revision: 1,
    event_type_id: TYPE,
    owner_user_id: "dddddddd-2222-4000-8000-00000000000d",
    contact_id: null,
    starts_at: START,
    ends_at: new Date(Date.parse(START) + minutesOfBlock * 60_000).toISOString(),
    status: "confirmed",
    time_zone: "America/Sao_Paulo",
    service_occurrence_id: about.occurrence ?? null,
    service_block: null,
    outcome_source_kind: null,
    outcome_message_id: null,
    outcome_recorded_at: null,
  };
  const type = {
    id: TYPE,
    duration_minutes: about.tipoDurationMin ?? 30,
    service_enabled: about.servico ?? false,
  };
  return {
    from: (table: string) => {
      if (table === "calendar_appointments") return { select: () => chain(row) };
      if (table === "calendar_event_types") return { select: () => chain(type) };
      return { select: () => chain(null), insert: () => chain(null), update: () => chain(null) };
    },
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "fn_appointment_change") return { data: null, error: null };
      patchRecorded = args.p_patch as Record<string, unknown>;
      return { data: { ...row, ...patchRecorded, revision: 2 }, error: null };
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  patchRecorded = null;
  timesFreeOfOrg.mockReset();
  timesFreeOfOrg.mockResolvedValue({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots: [{ inicio: new Date(START), fim: new Date(END_30) }],
  });
});

describe("PATCH accepts the chosen duration (#4450)", () => {
  it("⭐ the new duration becomes the END of the block, starting from the beginning that already exists", async () => {
    await changeAppointmentHandler(customerWith(), ctx, { id: APPOINTMENT, duration_minutes: 90 });

    expect(patchRecorded).not.toBeNull();

    expect(patchRecorded).toMatchObject({ ends_at: "2026-11-12T14:30:00.000Z" });

    expect(patchRecorded).not.toHaveProperty("starts_at");
  });

  it("⭐ free time conference uses NEW duration, not template", async () => {
    await changeAppointmentHandler(customerWith({ tipoDurationMin: 30 }), ctx, {
      id: APPOINTMENT,
      duration_minutes: 90,
    });

    expect(timesFreeOfOrg).toHaveBeenCalledTimes(1);
    const parameters = timesFreeOfOrg.mock.calls[0]?.[2] as { duracaoMin: number };
    expect(parameters.duracaoMin).toBe(90);
  });

  it("reschedule AND change the duration in the same PATCH: the end leaves the new beginning", async () => {
    const newStart = "2026-11-13T13:00:00.000Z";

    await changeAppointmentHandler(customerWith(), ctx, {
      id: APPOINTMENT,
      starts_at: newStart,
      duration_minutes: 45,
    });

    expect(patchRecorded).toMatchObject({
      starts_at: newStart,
      ends_at: "2026-11-13T13:45:00.000Z",
    });
  });

  it("⭐ BACKWARDS COMPATIBLE: PATCH without duration does not reset the block that already exists", async () => {
    await changeAppointmentHandler(customerWith({ tipoDurationMin: 30 }), ctx, {
      id: APPOINTMENT,
      notes: "cliente confirmou por telefone",
    });

    expect(patchRecorded).toMatchObject({ notes: "cliente confirmou por telefone" });
    expect(patchRecorded).not.toHaveProperty("ends_at");
    expect(patchRecorded).not.toHaveProperty("starts_at");
  });

  it("⭐ BACKWARDS COMPATIBLE: rescheduling without duration PRESERVES block length", async () => {


    await changeAppointmentHandler(customerWith({ tipoDurationMin: 30, duracaoDoBlocoMin: 90 }), ctx, {
      id: APPOINTMENT,
      starts_at: "2026-11-14T13:00:00.000Z",
    });

    expect(patchRecorded).toMatchObject({
      starts_at: "2026-11-14T13:00:00.000Z",
      ends_at: "2026-11-14T14:30:00.000Z",
    });
  });

  it("duration outside of 5…1440 is rejected with the creation code, and nothing is recorded", async () => {
    for (const invalidates of [3, 0, 1441, 30.5]) {
      const error = await changeAppointmentHandler(customerWith(), ctx, {
        id: APPOINTMENT,
        duration_minutes: invalidates,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as InstanceType<typeof ApiError>).code).toBe("agenda_duracao_invalida");
    }
    expect(patchRecorded).toBeNull();

    expect(timesFreeOfOrg).not.toHaveBeenCalled();
  });

  it("in a SERVICE, the duration does not change by the commitment — appointed refusal", async () => {
    const error = await changeAppointmentHandler(
      customerWith({ servico: true, occurrence: "99999999-2222-4000-8000-000000000009" }),
      ctx,
      { id: APPOINTMENT, duration_minutes: 45 },
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).code).toBe("agenda_duracao_do_servico");
    expect(patchRecorded).toBeNull();
  });
});