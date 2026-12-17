import { beforeAll, describe, expect, it, vi } from "vitest";

import type * as InboundTurnModule from "@/lib/agent-engine/agent/inbound-turn";
import type { JobRow } from "@/lib/agent-engine/queue/queue";

const runAgentTurn = vi.fn(async () => undefined);



vi.mock("@/lib/agent-engine/agent/inbound-turn", async (original) => {
  const real = await original<typeof InboundTurnModule>();
  return { ...real, runAgentTurn };
});

const ORG = "org-1";
const LEAD = "lead-1";
const CONVERSATION = "conversa-1";
const CHANNEL = "canal-1";

const boundary = { organization_id: ORG, contact_id: LEAD, conversation_id: CONVERSATION, service_revision: 1, demanda_id: null, demanda_revision: null };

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

  semColuna?: boolean;
}


function fakePool(opts: PoolOpts = {}) {
  const queries: string[] = [];

  const query = vi.fn(async (sql: string): Promise<{ rows: Array<Record<string, unknown>> }> => {
    queries.push(sql);
    if (sql.includes("d.fechada_em::text")) return { rows: [{ ...boundary, status: "open", demanda_fechada_em: null }] };
    if (opts.semColuna === true && /\bcs\.archived_at\b/.test(sql)) {
      throw Object.assign(new Error('column cs.archived_at does not exist'), { code: "42703" });
    }
    return {
      rows: [
        {
          id: CONVERSATION,
          channel_session_id: CHANNEL,
          archived_at: opts.semColuna === true ? null : (opts.archivedAt ?? null),
        },
      ],
    };
  });
  return { pool: { query } as never, query, consultas: queries };
}

const ctx = { workerId: "w1" };

let createHandler: typeof import("@/lib/agent-engine/agent/followup-turn").createFollowupTurnHandler;

beforeAll(async () => {
  ({ createFollowupTurnHandler: createHandler } = await import(
    "@/lib/agent-engine/agent/followup-turn"
  ));
}, 60_000);

function handler() {
  return createHandler({} as never);
}

describe("followup_turn — archived channel", () => {
  it("⭐ channel DELETED: the job dies with the written reason, without paying for the model shift", async () => {
    runAgentTurn.mockClear();
    const { pool } = fakePool({ archivedAt: "2026-08-01T10:00:00.000Z" });
    const run = handler();

    await expect(run(job(), pool, ctx)).rejects.toThrow(/channel archived/i);
    expect(runAgentTurn).not.toHaveBeenCalled();
  });

  it("ACTIVE channel: the turn happens (the guard did not kill the good path)", async () => {
    runAgentTurn.mockClear();
    const { pool } = fakePool({ archivedAt: null });
    const run = handler();

    await run(job(), pool, ctx);
    expect(runAgentTurn).toHaveBeenCalledTimes(1);
  });

  it("clone without migration 0106: the follow-up runs the same, the query does not explode", async () => {
    runAgentTurn.mockClear();
    const { pool, consultas: queries } = fakePool({ semColuna: true });
    const run = handler();

    await run(job(), pool, ctx);
    expect(runAgentTurn).toHaveBeenCalledTimes(1);

    expect(queries[0]).toMatch(/from conversations/);
  });

  it("contact without conversation and without number in the org: dead-letter, no shift against the void", async () => {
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

  it("job without source conversation does not create a thread on firing", async () => {
    runAgentTurn.mockClear();
    const { pool, query } = fakePool();
    query.mockImplementation(async (sql: string) => {
      if (/from conversations/.test(sql) && /select c\.id/.test(sql)) return { rows: [] };
      if (/from channel_sessions/.test(sql)) return { rows: [{ id: CHANNEL }] };
      if (/insert into conversations/.test(sql)) return { rows: [{ id: CONVERSATION }] };
      return { rows: [] };
    });
    const run = handler();

    await expect(run(job(), pool, ctx)).rejects.toThrow(/service_boundary_stale/);
    expect(runAgentTurn).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => /insert into conversations/.test(sql))).toBe(false);
  });
});
