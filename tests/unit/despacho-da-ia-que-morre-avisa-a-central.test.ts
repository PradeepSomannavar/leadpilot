import { describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { drainTick } from "@/lib/agent-engine/edge/crm/drain";

const KNOBS = { batchSize: 10, intervalMs: 0, idleIntervalMs: 0, debounceMs: 0, reapTimeoutMs: 60_000 };
const ORG = "abcd0000-0000-4000-8000-000000000001";
const REASON = "insert or update on table job_queue violates foreign key constraint";

interface Call {
  sql: string;
  params: unknown[];
}

function event(attempts: number) {
  return {
    id: "ev-1",
    organization_id: ORG,
    attempts,
    created_at: new Date().toISOString(),
    payload: {
      conversation_id: "11111111-1111-4111-8111-111111111111",
      contact_id: "22222222-2222-4222-8222-222222222222",
      channel_session_id: "33333333-3333-4333-8333-333333333333",
      inbound_message_id: "44444444-4444-4444-8444-444444444444",
    },
  };
}

function poolThatFailure(attempts: number, opts: { avisoFalha?: boolean } = {}) {
  const calls: Call[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (sql.includes("returning e.id")) return { rows: [event(attempts)] };
    if (sql.includes("ai_dispatch_mode")) throw new Error(REASON);
    if (sql.includes("insert into agent_inbox_items")) {
      if (opts.avisoFalha) throw new Error("Connection terminated unexpectedly");
      return { rows: [{ id: "aviso-1" }] };
    }
    return { rows: [] };
  });
  return { pool: { query } as unknown as pg.Pool, chamadas: calls };
}

function log() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

const notices = (calls: Call[]) =>
  calls.filter((c) => c.sql.includes("insert into agent_inbox_items"));

describe("drainTick — the dispatch that dies opens `event_dead` in the Center", () => {
  it("on the 5th attempt, mark dead AND open the warning, with the organization of the LINE and the reason", async () => {
    const { pool, chamadas: calls } = poolThatFailure(5);

    await drainTick(pool, KNOBS, log() as never);

    const morte = calls.find((c) => c.sql.includes("last_error = $3"));
    expect(morte?.params[1], "o evento não foi dado como morto").toBe("dead");

    const [notice] = notices(calls);
    expect(notice, "o despacho da IA morreu e ninguém ficou sabendo").toBeDefined();
    const [organization, kind, severity, titulo, body] = notice!.params as string[];
    expect({ organizacao: organization, kind, severidade: severity }).toEqual({
      organizacao: ORG,
      kind: "event_dead",
      severidade: "critical",
    });
    expect(titulo).toBe("The AI stopped replying to a customer message");
    expect(body).toContain(REASON);
    expect(body).toContain("Inbox");


    expect(body).not.toMatch(/reprocess/i);
  });

  it("the warning uses dedupe by KIND AND TITLE — one open per organization, which another event_dead does not shut down", async () => {
    const { pool, chamadas: calls } = poolThatFailure(5);

    await drainTick(pool, KNOBS, log() as never);

    const [notice] = notices(calls);
    expect(notice!.sql).toMatch(/where not exists/);
    expect(notice!.params[7], "dedupe por kind+ref: cada morte abriria um aviso").toBe(false);
    expect(notice!.params[8], "dedupe só por kind: o aviso de mídia aberto cala este").toBe(true);
  });

  it("failure that will still try again does not warn (control)", async () => {
    const { pool, chamadas: calls } = poolThatFailure(2);

    await drainTick(pool, KNOBS, log() as never);

    const rescheduled = calls.find((c) => c.sql.includes("last_error = $3"));
    expect(rescheduled?.params[1]).toBe("pending");
    expect(notices(calls), "avisou antes de o evento morrer — cinco avisos por despacho").toHaveLength(0);
  });

  it("warning that failure does not drop the tick — and remains in the log", async () => {
    const { pool } = poolThatFailure(5, { avisoFalha: true });
    const l = log();

    await expect(drainTick(pool, KNOBS, l as never)).resolves.toBe(1);
    expect(l.error).toHaveBeenCalledWith(
      "drain: aviso de despacho morto falhou",
      expect.objectContaining({ event_id: "ev-1" }),
    );
  });
});
