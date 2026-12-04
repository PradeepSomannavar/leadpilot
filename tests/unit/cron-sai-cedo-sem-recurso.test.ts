import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { esquecerRetrato, RECURSOS_DO_CRON, type RecursoDoCron, semearRetrato } from "@/lib/cron/piso-ocioso";

const state = vi.hoisted(() => ({

  consultas: {} as Record<string, number>,
  rpcs: [] as string[],
  rodada: 0,
}));

function chain(table: string): Record<string, unknown> {
  state.consultas[table] = (state.consultas[table] ?? 0) + 1;
  const answer = { data: [], error: null };
  const step: Record<string, unknown> = {};
  for (const verbo of ["select", "eq", "neq", "in", "is", "lt", "lte", "gt", "gte", "order", "limit", "update", "delete"]) {
    step[verbo] = () => chain(table);
  }
  step.maybeSingle = async () => ({ data: null, error: null });
  step.single = async () => ({ data: null, error: null });
  step.insert = async () => ({ data: null, error: null });
  step.upsert = async () => ({ data: null, error: null });

  step.then = (resolve: (v: unknown) => unknown) => Promise.resolve(answer).then(resolve);
  return step;
}

const customerFalse = {
  from: (table: string) => chain(table),
  rpc: (fn: string) => {
    state.rpcs.push(fn);
    return Promise.resolve({ data: 0, error: null });
  },
};

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse }));
vi.mock("@/lib/channels/reprocessar-arquivo-de-webhook", () => ({
  reprocessarArquivoDeWebhooks: async () => {
    state.rodada += 1;
    return { lidas: 0, processadas: 0, ainda_falhando: 0, desistidas: 0 };
  },
}));
vi.mock("@/lib/followup/engine", () => ({
  createSupabaseAdminClient: () => ({}) as never,
  runFollowupTick: async () => {
    state.rodada += 1;
    return { claimed: 0, advanced: 0, scheduled: 0, failed: 0, dead: 0 };
  },
}));
vi.mock("@/lib/followup/agent-followup-gate", () => ({ createSupabaseFollowupGateDb: () => ({}) as never }));
vi.mock("@/lib/followup/silence-sweep", () => ({
  createSupabaseSilenceSweepDb: () => ({}) as never,
  runSilenceSweep: async () => {
    state.rodada += 1;
    return { enrolled: 0, pointers_gated_out: 0, skipped_existing: 0, skipped_cooldown: 0 };
  },
}));
vi.mock("@/lib/followup/enviar-texto-fixo", () => ({
  enviarTextoFixoPendente: async () => {
    state.rodada += 1;
  },
}));
vi.mock("@/lib/followup/atendimento", () => ({ encerrarRoteirosVencidos: async () => 0 }));
vi.mock("@/lib/channels/aviso-do-agendador", () => ({ sincronizarAvisoDoAgendador: async () => undefined }));
vi.mock("@/lib/channels/central-de-pausa", () => ({ sincronizarAvisoDePausa: async () => undefined }));

import { GET as webhookReplay } from "@/app/api/v1/cron/webhook-replay/route";
import { GET as followupFlowWorker } from "@/app/api/v1/cron/followup-flow-worker/route";
import { GET as channelPauseScheduler } from "@/app/api/v1/cron/channel-pause-scheduler/route";
import { GET as propostaTravada } from "@/app/api/v1/cron/proposta-travada/route";

type Route = (req: NextRequest) => Promise<Response>;

function call(route: Route, path: string): Promise<Response> {
  return route(new NextRequest(`http://local/api/v1/cron/${path}`, { headers: { authorization: "Bearer teste" } }));
}

const dataOf = async (response: Response) => ((await response.json()) as { data: Record<string, unknown> }).data;


function snapshot(turnedOff: Partial<Record<RecursoDoCron, false>>): void {
  semearRetrato({
    ...(Object.fromEntries(RECURSOS_DO_CRON.map((r) => [r, true])) as Record<RecursoDoCron, boolean>),
    ...turnedOff,
  });
}

afterEach(() => {
  esquecerRetrato();
});

beforeEach(() => {
  esquecerRetrato();
  state.consultas = {};
  state.rpcs = [];
  state.rodada = 0;
});

describe("webhook-replay", () => {
  it("off: exits early, without ANY from() to PostgREST", async () => {
    snapshot({ webhook_replay: false });
    const data = await dataOf(await call(webhookReplay, "webhook-replay"));

    expect(data).toMatchObject({ pulado: "recurso_ocioso" });
    expect(state.rodada).toBe(0);
    expect(state.consultas).toEqual({});
  });

  it("on: replay runs", async () => {
    snapshot({});
    await call(webhookReplay, "webhook-replay");
    expect(state.rodada).toBe(1);
  });
});

describe("followup-flow-worker", () => {
  it("the three resources turned off: none of the three rounds and none of the from()", async () => {
    snapshot({ followup: false, followup_silencio: false, fila_followup: false });
    const data = await dataOf(await call(followupFlowWorker, "followup-flow-worker"));

    expect(data).toMatchObject({
      claimed: 0,
      recursos: { followup: false, followup_silencio: false, fila_followup: false },
    });
    expect(state.rodada).toBe(0);


    expect(state.consultas).toEqual({});
    expect(state.rpcs).toEqual(["fn_appointment_confirmation_sweep"]);
  });

  it("only the follow-up on: the tick runs and the silence/drain does not", async () => {
    snapshot({ followup_silencio: false, fila_followup: false });
    const data = await dataOf(await call(followupFlowWorker, "followup-flow-worker"));

    expect(data).toMatchObject({ recursos: { followup: true, followup_silencio: false, fila_followup: false } });
    expect(state.rodada).toBe(1);
  });
});

describe("channel-pause-scheduler", () => {
  it("off: exits early, without ANY from() to PostgREST", async () => {
    snapshot({ pausa_de_canal: false });
    const data = await dataOf(await call(channelPauseScheduler, "channel-pause-scheduler"));

    expect(data).toMatchObject({ pulado: "recurso_ocioso" });
    expect(state.consultas).toEqual({});
  });

  it("on: the knock reads the real windows", async () => {
    snapshot({});
    await call(channelPauseScheduler, "channel-pause-scheduler");
    expect(state.consultas.channel_schedules).toBeGreaterThan(0);
  });
});

describe("proposal-locked", () => {
  it("off: exits early, without ANY from() to PostgREST", async () => {
    snapshot({ propostas: false });
    const data = await dataOf(await call(propostaTravada, "proposta-travada"));

    expect(data).toMatchObject({ pulado: "recurso_ocioso" });
    expect(state.consultas).toEqual({});
  });

  it("on: scans proposals in `enviando`", async () => {
    snapshot({});
    await call(propostaTravada, "proposta-travada");
    expect(state.consultas.crm_proposals).toBeGreaterThan(0);
  });
});
