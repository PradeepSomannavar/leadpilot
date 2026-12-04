import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { esquecerRetrato, RECURSOS_DO_CRON } from "@/lib/cron/piso-ocioso";

const state = vi.hoisted(() => ({

  retrato: {} as Record<string, boolean>,

  leituras: 0,

  enrolled: 0,

  ticks: 0,
}));

const customerFalse = {

  from: () => {
    const step: Record<string, unknown> = {};
    for (const verbo of ["select", "eq", "neq", "in", "is", "lt", "lte", "gt", "gte", "order", "limit", "update", "delete"]) {
      step[verbo] = () => step;
    }
    step.maybeSingle = async () => ({ data: null, error: null });
    step.single = async () => ({ data: null, error: null });
    step.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
    return step;
  },
  rpc: () => Promise.resolve({ data: 0, error: null }),
};

vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({
    query: async () => {
      state.leituras += 1;
      return { rows: [{ ...state.retrato }], rowCount: 1 };
    },
  }),
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse }));
vi.mock("@/lib/followup/engine", () => ({
  createSupabaseAdminClient: () => ({}) as never,
  runFollowupTick: async () => {
    state.ticks += 1;
    return { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };
  },
}));
vi.mock("@/lib/followup/agent-followup-gate", () => ({ createSupabaseFollowupGateDb: () => ({}) as never }));
vi.mock("@/lib/followup/silence-sweep", () => ({
  createSupabaseSilenceSweepDb: () => ({}) as never,
  runSilenceSweep: async () => ({
    enrolled: state.enrolled,
    pointers_gated_out: 0,
    skipped_existing: 0,
    skipped_cooldown: 0,
  }),
}));
vi.mock("@/lib/followup/enviar-texto-fixo", () => ({ enviarTextoFixoPendente: async () => 0 }));
vi.mock("@/lib/followup/atendimento", () => ({ encerrarRoteirosVencidos: async () => 0 }));

import { GET } from "@/app/api/v1/cron/followup-flow-worker/route";

const beat = () =>
  GET(new NextRequest("http://local/api/v1/cron/followup-flow-worker", { headers: { authorization: "Bearer t" } }));

beforeEach(() => {
  esquecerRetrato();
  state.retrato = Object.fromEntries(RECURSOS_DO_CRON.map((r) => [r, false])) as Record<string, boolean>;
  state.leituras = 0;
  state.ticks = 0;
  state.enrolled = 0;
});

describe("followup-flow-worker: work created in the beat itself is seen in the following (#3694)", () => {
  it("scan entered → the next beat RE-reads the resources and the engine runs", async () => {

    state.retrato.followup = false;
    state.retrato.followup_silencio = true;
    state.enrolled = 1;

    await beat();
    expect(state.ticks).toBe(0);


    state.enrolled = 0;
    state.retrato.followup = true;



    await beat();

    expect(state.leituras).toBe(2);
    expect(state.ticks).toBe(1);
  });

  it("without movement, the next beat is served from the cache — the issue economy still stands", async () => {
    state.retrato.followup = false;
    state.retrato.followup_silencio = false;

    await beat();
    await beat();

    expect(state.leituras).toBe(1);
    expect(state.ticks).toBe(0);
  });
});
