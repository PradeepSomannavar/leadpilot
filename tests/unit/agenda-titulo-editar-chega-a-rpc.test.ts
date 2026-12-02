import { beforeEach, describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { HandlerCtx } from "@/lib/api/handlers/types";

const { alterarAgendamentoHandler: changeAppointmentHandler } = await import("@/app/api/v1/agenda/agendamentos/_handler");
const { ApiError } = await import("@/lib/api/types");

const ORG = "aaaaaaaa-2222-4000-8000-00000000000a";
const APPOINTMENT = "ffffffff-2222-4000-8000-00000000000f";

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "bbbbbbbb-2222-4000-8000-00000000000b", role: "manager" },
  requestId: "req-titulo",
} as unknown as HandlerCtx;


let patchOfRpc: Record<string, unknown> | null;
let rpcCall = 0;

function customer(): SupabaseClient {
  const row = {
    id: APPOINTMENT,
    revision: 1,
    event_type_id: "cccccccc-2222-4000-8000-00000000000c",
    owner_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
    contact_id: null,
    title: "Avaliação inicial",
    starts_at: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    ends_at: new Date(Date.now() + 4 * 3_600_000).toISOString(),
    status: "confirmed",
    time_zone: "America/Sao_Paulo",
    service_occurrence_id: null,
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
      update: () => {
        const chain: Record<string, unknown> = {};
        for (const m of ["eq"]) chain[m] = () => chain;
        chain.select = () => chain;
        chain.single = async () => ({ data: row, error: null });
        return chain;
      },
      insert: () => ({ select: () => ({ single: async () => ({ data: {}, error: null }) }) }),
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "fn_appointment_change") return { data: null, error: null };
      rpcCall += 1;
      patchOfRpc = args.p_patch as Record<string, unknown>;
      return { data: { ...row, ...patchOfRpc, revision: 2 }, error: null };
    },
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  patchOfRpc = null;
  rpcCall = 0;
});

describe("edit only the title reaches the PRC (#3776)", () => {
  it("`title` goes in `p_patch.title`, trimmed and ALONE", async () => {
    const saved = await changeAppointmentHandler(customer(), ctx, {
      id: APPOINTMENT,
      title: "  Consulta de retorno  ",
    });

    expect(patchOfRpc).toEqual({ title: "Consulta de retorno" });
    expect(saved.title).toBe("Consulta de retorno");
  });

  it("`title` empty is refusal BEFORE writing — and the RPC is not called", async () => {
    const error = await changeAppointmentHandler(customer(), ctx, {
      id: APPOINTMENT,
      title: "   ",
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).code).toBe("agenda_titulo_vazio");
    expect((error as InstanceType<typeof ApiError>).status).toBe(422);
    expect(rpcCall).toBe(0);
  });

  it("patch without `title` DOES NOT put the key in `p_patch` — absent is not empty", async () => {
    await changeAppointmentHandler(customer(), ctx, {
      id: APPOINTMENT,
      notes: "anotação interna",
    });

    expect(patchOfRpc).toEqual({ notes: "anotação interna" });
    expect(patchOfRpc).not.toHaveProperty("title");
  });
});
