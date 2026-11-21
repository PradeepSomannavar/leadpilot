import { beforeAll, describe, expect, it, vi } from "vitest";

import type * as InboundTurnModule from "@/lib/agent-engine/agent/inbound-turn";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const runAgentTurn = vi.fn(async () => undefined);

// Só `runAgentTurn` é dublado: o resto do módulo (JobSettledError, ritualBlocks)
// continua real, e é dele que o handler depende para chegar até a guarda.
vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => {
  const real = await original<typeof InboundTurnModule>();
  return { ...real, runAgentTurn };
});

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSA = "conversa-1";
const CANAL = "canal-1";

const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSA, service_revision: 1, demanda_id: null, demanda_revision: null };

function job(over: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1",
    organization_id: ORG,
    contact_id: LEAD,
    kind: "followup_turn",
    source_event_id: null,
    payload: { service_boundary: boundary },
    status: "running",
    priority: 0,
    run_after: new Date(),
    attempts: 1,
    max_attempts: 3,
    last_error: null,
    locked_by: "w1",
    locked_at: new Date(),
    created_at: new Date(),
    ...over,
  } as JobRow;
}

interface PoolOpts {
  archivedAt?: string | null;
  /** Clone sem a migration 0106: a coluna simplesmente não existe na tabela. */
  semColuna?: boolean;
}

/** Pool que responde como o Postgres responderia, inclusive quando erra. */
function fakePool(opts: PoolOpts = {}) {
  const consultas: string[] = [];
  // Cada SQL devolve um shape diferente; o dublê não tenta unificar colunas.
  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {
    consultas.push(sql);
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (opts.semColuna === true && /\bcs\.archived_at\b/.test(sql)) {
      throw Object.assign(new Error('column cs.archived_at does not exist'), { code: "42703" });
    }
    return {
      rows: [
        {
          id: CONVERSA,
          channel_session_id: CANAL,
          archived_at: opts.semColuna === true ? null : (opts.archivedAt ?? null),
        },
      ],
    };
  });
  return { pool: { query } as never, query, consultas };
}

const ctx = { workerId: "w1" };

let criarHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: criarHandler } = await import(
    "@/lib/agent-engine/agent/followup-turn"
  ));
}, 60_000);

function handler() {
  return criarHandler({} as never);
}

describe("followup_turn — canal arquivado", () => {
  it("⭐ canal EXCLUÍDO: o job morre com o motivo escrito, sem pagar o turno de modelo", async () => {
    runAgentTurn.mockClear();
    const { pool } = fakePool({ archivedAt: "2026-08-01T10:00:00.000Z" });
    const run = handler();

    await expect(run(job(), pool, ctx)).rejects.toThrow(/channel archived/i);
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it("canal ATIVO: o turno acontece (a guarda não matou o caminho bom)", async () => {
    runAgentTurn.mockClear();
    const { pool } = fakePool({ archivedAt: null });
    const run = handler();

    await run(job(), pool, ctx);
    expect(runAgentTurn).toHaveBeenCalledTimes(1);
  });

  it("clone sem a migration 0106: o follow-up roda igual, a consulta não explode", async () => {
    runAgentTurn.mockClear();
    const { pool, consultas } = fakePool({ semColuna: true });
    const run = handler();

    await run(job(), pool, ctx);
    expect(runAgentTurn).toHaveBeenCalledTimes(1);
    // Não-vacuidade: a consulta que rodou é mesmo a que resolve a conversa.
    expect(consultas[0]).toMatch(/from conversations/);
  });

  it("contato sem conversa e sem número na org: dead-letter, não turno contra o vazio", async () => {
    runAgentTurn.mockClear();
    const { pool, query } = fakePool();
    query.mockImplementation(async (sql: string) => {
      if (/from conversations/.test(sql) && /select c\.id/.test(sql)) return { rows: [] };
      if (/from channel_sessions/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const run = handler();

    await expect(run(job(), pool, ctx)).rejects.toThrow(/service_boundary_stale/i);
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it("job sem conversa de origem não cria uma thread no disparo", async () => {
    runAgentTurn.mockClear();
    const { pool, query } = fakePool();
    query.mockImplementation(async (sql: string) => {
      if (/from conversations/.test(sql) && /select c\.id/.test(sql)) return { rows: [] };
      if (/from channel_sessions/.test(sql)) return { rows: [{ id: CANAL }] };
      if (/insert into conversations/.test(sql)) return { rows: [{ id: CONVERSA }] };
      return { rows: [] };
    });
    const run = handler();

    await expect(run(job(), pool, ctx)).rejects.toThrow(/service_boundary_stale/);
    expect(runAgentTurn).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => /insert into conversations/.test(sql))).toBe(false);
  });
});
