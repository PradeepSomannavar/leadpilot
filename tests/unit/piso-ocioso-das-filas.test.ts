import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { esquecerRetrato, RECURSOS_DO_CRON, type RecursoDoCron, semearRetrato } from "@/lib/cron/piso-ocioso";

const state = vi.hoisted(() => ({

  consultas: {} as Record<string, number>,
  rpcs: [] as string[],

  podaDaFilaDeRedacao: 0,
  revogacaoDeMcp: 0,
}));

function chain(table: string): Record<string, unknown> {
  state.consultas[table] = (state.consultas[table] ?? 0) + 1;
  const step: Record<string, unknown> = {};
  for (const verbo of [
    "select",
    "eq",
    "neq",
    "in",
    "is",
    "not",
    "or",
    "lt",
    "lte",
    "gt",
    "gte",
    "order",
    "limit",
    "update",
    "delete",
  ]) {
    step[verbo] = () => chain(table);
  }
  step.maybeSingle = async () => ({ data: null, error: null });
  step.single = async () => ({ data: null, error: null });
  step.insert = async () => ({ data: null, error: null });
  step.upsert = async () => ({ data: null, error: null });

  step.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null, count: 0 }).then(resolve);
  return step;
}

const customerFalse = {
  from: (table: string) => chain(table),
  rpc: (fn: string) => {
    state.rpcs.push(fn);
    return Promise.resolve({ data: [], error: null });
  },
};

vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/logger", () => ({ logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customerFalse }));
vi.mock("@/lib/lgpd/storage-redaction-queue", () => ({
  drainStorageRedactionQueue: async () => {
    state.podaDaFilaDeRedacao += 1;
    return { processados: 0 };
  },
}));
vi.mock("@/lib/mcp/servidor-externo/do-agente/revogacao", () => ({
  revogarVencidas: async () => {
    state.revogacaoDeMcp += 1;
    return { revogadas: 0, apagadas: 0, pedidosPodados: 0 };
  },
}));

async function call(route: string): Promise<{ status: number; body: { data?: { pulado?: string } } }> {
  const mod = (await import(`@/app/api/v1/cron/${route}/route`)) as {
    GET: (r: NextRequest) => Promise<Response>;
  };
  const response = await mod.GET(
    new NextRequest(`http://localhost/api/v1/cron/${route}`, { headers: { authorization: "Bearer teste" } }),
  );
  return { status: response.status, body: (await response.json()) as { data?: { pulado?: string } } };
}

const all = (value: boolean) =>
  Object.fromEntries(RECURSOS_DO_CRON.map((r) => [r, value])) as Record<RecursoDoCron, boolean>;


function snapshot(turnedOff: Partial<Record<RecursoDoCron, false>> = {}): void {
  semearRetrato({ ...all(true), ...turnedOff });
}

interface Case {
  rota: string;
  recurso: RecursoDoCron;

  prova: () => number;
}

const CASES: Case[] = [
  { rota: "snooze-watcher", recurso: "fila_de_soneca", prova: () => state.consultas.conversations ?? 0 },
  { rota: "recover-stuck-messages", recurso: "mensagem_presa", prova: () => state.consultas.messages ?? 0 },
  { rota: "recover-stuck-calls", recurso: "ligacao_presa", prova: () => state.consultas.voice_calls ?? 0 },
  { rota: "storage-redaction", recurso: "redacao_de_storage", prova: () => state.podaDaFilaDeRedacao },
  { rota: "handoff-devolucao", recurso: "devolucao_de_handoff", prova: () => state.consultas.organizations ?? 0 },
  { rota: "rodizio-devolucao", recurso: "devolucao_ao_rodizio", prova: () => state.consultas.organizations ?? 0 },
  { rota: "channel-health", recurso: "canal_vigiado", prova: () => state.consultas.channel_sessions ?? 0 },
  { rota: "mcp-oauth-revogacao", recurso: "mcp_a_revogar", prova: () => state.revogacaoDeMcp },
  { rota: "task-reminder", recurso: "lembrete_de_tarefa", prova: () => state.consultas.crm_tasks ?? 0 },
  { rota: "agenda-reminder", recurso: "lembrete_de_agenda", prova: () => state.consultas.calendar_appointments ?? 0 },
];

beforeEach(() => {
  esquecerRetrato();
  state.consultas = {};
  state.rpcs = [];
  state.podaDaFilaDeRedacao = 0;
  state.revogacaoDeMcp = 0;
});



afterEach(() => {
  esquecerRetrato();
});

describe.each(CASES)("cron $route", ({ rota: route, recurso: resource, prova: proof }) => {
  it("feature off: exits early, without ANY from()/rpc() to PostgREST", async () => {
    snapshot({ [resource]: false });
    const response = await call(route);

    expect(response.status).toBe(200);
    expect(response.body.data?.pulado).toBe("recurso_ocioso");
    expect(state.consultas).toEqual({});
    expect(state.rpcs).toEqual([]);
    expect(proof()).toBe(0);
  });

  it("On feature: the round spins (positive control)", async () => {
    snapshot();
    const response = await call(route);

    expect(response.status).toBe(200);
    expect(response.body.data?.pulado).toBeUndefined();
    expect(proof()).toBeGreaterThan(0);
  });
});

describe("⭐ the resource that starts to be used returns in the next cycle", () => {
  it("the round reads the portrait again after TTL — no frozen flag", async () => {

    snapshot({ fila_de_soneca: false });
    expect((await call("snooze-watcher")).body.data?.pulado).toBe("recurso_ocioso");

    semearRetrato(all(true), Date.now() - 1);
    const response = await call("snooze-watcher");
    expect(response.body.data?.pulado).toBeUndefined();
    expect(state.consultas.conversations ?? 0).toBeGreaterThan(0);
  });

  it("turning off a resource does not turn off its neighbors", async () => {
    snapshot({ fila_de_soneca: false });
    const snooze = await call("snooze-watcher");
    const prey = await call("recover-stuck-messages");

    expect(snooze.body.data?.pulado).toBe("recurso_ocioso");
    expect(prey.body.data?.pulado).toBeUndefined();
    expect(state.consultas.messages ?? 0).toBeGreaterThan(0);
  });
});
