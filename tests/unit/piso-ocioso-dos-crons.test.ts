import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { esquecerRetrato, RECURSOS_DO_CRON, type RecursoDoCron, semearRetrato } from "@/lib/cron/piso-ocioso";

const h = vi.hoisted(() => ({
  reqs: [] as string[],
  tickProspecting: vi.fn(async () => ({ rodada: "prospeccao" })),
  rodadaDeCampanha: vi.fn(async () => ({ enviadas: 0, pulados: 0, concluidas: 0, promovidas: 0 })),
  rodadaDeHistorico: vi.fn(async () => ({ status: "concluida", gravadas: 0 })),
  candidatos: vi.fn(async () => ({ data: [], error: null })),
  routing: vi.fn(async () => ({ batch_size: 0, outcomes: {}, errors: [] })),
}));

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      h.reqs.push(`from:${table}`);
      return chainable();
    },
    rpc: (name: string) => {
      h.reqs.push(`rpc:${name}`);
      return chainable();
    },
  }),
}));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ query: async () => ({ rows: [], rowCount: 0 }) }),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock("@/lib/prospecting/worker", () => ({ tickProspecting: h.tickProspecting }));
vi.mock("@/lib/routing/worker", () => ({ runRoutingWorker: h.routing }));
vi.mock("@/lib/campanhas/rodada", () => ({ rodarUmaRodadaDeCampanha: h.rodadaDeCampanha }));
vi.mock("@/lib/channels/historico/rodada", () => ({
  rodarUmaRodada: h.rodadaDeHistorico,
  TETO_PADRAO: {},
}));
vi.mock("@/lib/agenda/google/calendar-executor", () => ({
  refreshCatalog: vi.fn(async () => undefined),
  syncCalendar: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agenda/google/membros", () => ({ onlyFromActiveMembers: async () => [] }));
vi.mock("@/lib/agenda/google/candidates", () => ({ googlePushCandidates: h.candidatos }));
vi.mock("@/lib/agenda/google/sync-executor", () => ({ reconcileAppointment: vi.fn() }));


function chainable(): unknown {
  const target: Record<string, unknown> = {};
  const proxy: unknown = new Proxy(target, {
    get(t, prop: string) {
      if (prop === "then")
        return (resolve: (v: unknown) => unknown) =>
          resolve({ data: [], error: null, count: 0, status: 200, statusText: "OK" });
      if (prop === "maybeSingle" || prop === "single") return async () => ({ data: null, error: null });
      return () => proxy;
    },
  });
  return proxy;
}

interface Case {
  rota: string;

  trabalho: () => number;

  exigeBanco: boolean;

  provaDoCaminhoNormal: () => number;
}

const CASES: Case[] = [
  {
    rota: "prospecting",
    trabalho: () => h.tickProspecting.mock.calls.length,
    exigeBanco: false,


    provaDoCaminhoNormal: () => h.tickProspecting.mock.calls.length,
  },
  {
    rota: "campaign-worker",
    trabalho: () => h.rodadaDeCampanha.mock.calls.length,
    exigeBanco: false,

    provaDoCaminhoNormal: () => h.rodadaDeCampanha.mock.calls.length,
  },
  {
    rota: "historico-import",
    trabalho: () => h.rodadaDeHistorico.mock.calls.length,
    exigeBanco: true,


    provaDoCaminhoNormal: () => h.reqs.length,
  },
  {
    rota: "agenda-google-sync",
    trabalho: () => h.candidatos.mock.calls.length,
    exigeBanco: true,
    provaDoCaminhoNormal: () => h.reqs.length,
  },
  {
    rota: "agenda-google-push",
    trabalho: () => h.candidatos.mock.calls.length,
    exigeBanco: false,
    provaDoCaminhoNormal: () => h.candidatos.mock.calls.length,
  },
  {
    rota: "routing-worker",
    trabalho: () => h.routing.mock.calls.length,


    exigeBanco: false,
    provaDoCaminhoNormal: () => h.routing.mock.calls.length,
  },
];

async function call(route: string): Promise<{ status: number; body: { data?: { pulado?: string } } }> {
  const mod = (await import(`@/app/api/v1/cron/${route}/route`)) as {
    GET: (r: NextRequest) => Promise<Response>;
  };
  const response = await mod.GET(new NextRequest(`http://localhost/api/v1/cron/${route}`));
  return { status: response.status, body: (await response.json()) as { data?: { pulado?: string } } };
}

const all = (value: boolean) =>
  Object.fromEntries(RECURSOS_DO_CRON.map((r) => [r, value])) as Record<RecursoDoCron, boolean>;
const ALL_TURNED_OFF = all(false);
const ALL_LINKED = all(true);

beforeEach(() => {
  h.reqs = [];
  vi.clearAllMocks();
  esquecerRetrato();
});

afterEach(() => {
  esquecerRetrato();
});

describe.each(CASES)("cron $route", ({ rota: route, trabalho: work, exigeBanco: requiresDatabase, provaDoCaminhoNormal: proofPathNormal }) => {
  it("feature off: exits early, without touching Supabase and without running the job", async () => {
    semearRetrato(ALL_TURNED_OFF);
    const response = await call(route);

    expect(response.status).toBe(200);
    expect(response.body.data?.pulado).toBe("recurso_ocioso");
    expect(h.reqs).toEqual([]);
    expect(work()).toBe(0);
  });

  it("feature on: cron keeps running (positive control)", async () => {
    semearRetrato(ALL_LINKED);
    const response = await call(route);

    expect(response.status).toBe(200);
    expect(response.body.data?.pulado).toBeUndefined();
    expect(proofPathNormal()).toBeGreaterThan(0);
    if (requiresDatabase) expect(h.reqs.length).toBeGreaterThan(0);
  });
});

describe("cron agenda-google-push: the gate is the one for the route, not the one for the healthy connection", () => {
  it("without a healthy connection, but with a commitment to push: the push RODA", async () => {
    semearRetrato({ ...ALL_TURNED_OFF, agenda_google_push: true });
    const response = await call("agenda-google-push");

    expect(response.status).toBe(200);
    expect(response.body.data?.pulado).toBeUndefined();
    expect(h.candidatos).toHaveBeenCalledOnce();
  });

  it("with a healthy connection, but no commitment to push: the push comes out early", async () => {
    semearRetrato({ ...ALL_LINKED, agenda_google_push: false });
    const response = await call("agenda-google-push");

    expect(response.body.data?.pulado).toBe("recurso_ocioso");
    expect(h.candidatos).not.toHaveBeenCalled();
  });
});
