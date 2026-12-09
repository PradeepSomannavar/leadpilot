import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/lib/calendar/consulta", async (original) => {
  const real = await original<typeof import("@/lib/calendar/consulta")>();
  return { ...real, organizationAvailableSlots: vi.fn() };
});

const { updateAppointmentHandler: changeAppointmentHandler } = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { ApiError } = await import("@/lib/api/types");

const ORG = "aaaaaaaa-1111-4000-8000-00000000000a";
const APPOINTMENT = "ffffffff-1111-4000-8000-00000000000f";

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "bbbbbbbb-1111-4000-8000-00000000000b", role: "manager" },
  requestId: "req-1",
} as unknown as HandlerCtx;

const DAY = 86_400_000;
let updated: Record<string, unknown> | null;


function customerWith(startsAt: string, status: string): SupabaseClient {
  const row = {
    id: APPOINTMENT,
    revision: 1,
    event_type_id: "cccccccc-1111-4000-8000-00000000000c",
    owner_user_id: "dddddddd-1111-4000-8000-00000000000d",
    contact_id: "eeeeeeee-1111-4000-8000-00000000000e",
    starts_at: startsAt,
    status,
    time_zone: "America/Sao_Paulo",
  };
  const reading = () => {
    const chain: Record<string, unknown> = {};
    for (const m of ["eq", "order", "limit", "in", "is", "not"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: row, error: null });
    chain.single = async () => ({ data: row, error: null });
    return chain;
  };
  return {
    from: () => ({
      select: () => reading(),
      update: (change: Record<string, unknown>) => {
        updated = change;
        const chain: Record<string, unknown> = {};
        for (const m of ["eq"]) chain[m] = () => chain;
        chain.select = () => chain;
        chain.single = async () => ({ data: { ...row, ...change }, error: null });
        return chain;
      },
      insert: () => ({ select: () => ({ single: async () => ({ data: {}, error: null }) }) }),
    }),
    rpc: async (name:string,args:Record<string,unknown>) => {
      if(name!=="fn_appointment_change") return {data:null,error:null};
      expect(args.p_org).toBe(ORG);expect(args.p_id).toBe(APPOINTMENT);expect(args.p_revision).toBe(1);
      updated=args.p_patch as Record<string,unknown>;
      return {data:{...row,...updated,revision:2},error:null};
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  updated = null;
});

describe("outcome of future commitment is refused", () => {
  for (const outcome of ["completed", "no_show"] as const) {
    it(`\`${outcome}\` in an appointment tomorrow is refused, and nothing is recorded`, async () => {
      const tomorrow = new Date(Date.now() + DAY).toISOString();

      const error = await changeAppointmentHandler(
        customerWith(tomorrow, "confirmed"),
        ctx,
        { id: APPOINTMENT, status: outcome },
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as InstanceType<typeof ApiError>).code).toBe("agenda_ainda_nao_aconteceu");


      expect(updated).toBeNull();
    });
  }

  it("the SAME outcome, in yesterday's commitment, is accepted - the guard does not become a wall", async () => {


    const yesterday = new Date(Date.now() - DAY).toISOString();

    await changeAppointmentHandler(customerWith(yesterday, "confirmed"), ctx, {
      id: APPOINTMENT,
      status: "no_show",
    });

    expect(updated).toMatchObject({ status: "no_show" });
  });

  it("CONFIRMING a future appointment is still released — this is the normal case", async () => {
    const tomorrow = new Date(Date.now() + DAY).toISOString();

    await changeAppointmentHandler(customerWith(tomorrow, "pending"), ctx, {
      id: APPOINTMENT,
      status: "confirmed",
    });

    expect(updated).toMatchObject({ status: "confirmed" });
  });
});
