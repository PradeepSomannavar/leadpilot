import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { runBeforeSend, type RunBeforeSendArgs } from "@/lib/agent-engine/guardrails/before-send";

type Events = string[];

function poolFalse(
  events: Events,
  options: { ligado?: boolean; falharNoEstilo?: boolean } = {},
) {
  const style = (s: string): { rows: unknown[] } | null => {
    if (!s.includes("org_guardrail_layers") || !s.includes("any(")) return null;
    events.push("le_estilo");
    if (options.falharNoEstilo === true) throw new Error("db indisponível");
    return {
      rows: options.ligado === true ? [{ layer: "estilo:sem_travessao_longo", enabled: true }] : [],
    };
  };
  const client = {
    query: vi.fn(async (sql: string): Promise<{ rows: unknown[] }> => {
      const s = String(sql).toLowerCase().trim();
      const ofStyle = style(s);
      if (ofStyle !== null) return ofStyle;
      if (s.includes("pg_advisory_xact_lock")) events.push("lock");
      if (s === "begin") events.push("begin");
      if (s === "commit") events.push("commit");
      if (s === "rollback") events.push("rollback");
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  const pool = {
    connect: vi.fn(async () => {
      events.push("connect");
      return client;
    }),
    query: vi.fn(async (sql: string) => style(String(sql).toLowerCase().trim()) ?? { rows: [{ id: "trace-1" }] }),
  };
  return { pool: pool as unknown as pg.Pool, client };
}

function argsOfShift(pool: pg.Pool, extras: Partial<RunBeforeSendArgs> = {}): RunBeforeSendArgs {
  return {
    pool,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    tenantId: "00000000-0000-4000-8000-000000000001",
    leadId: "00000000-0000-4000-8000-000000000002",
    jobId: "00000000-0000-4000-8000-000000000003",
    channelSessionId: "00000000-0000-4000-8000-000000000004",
    body: "Olá — segue o orçamento",
    optedOutThisTurn: false,
    crmDailyLimit: null,
    now: new Date("2026-09-19T12:00:00.000Z"),
    rng: () => 0,
    sleep: async () => {},
    gates: [],
    send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),


    enforceInternalVocabulary: true,
    ...extras,
  };
}

describe("style adjustment achieves the text that comes out", () => {
  it("the body that arrives at the channel is the rewritten one, not that of the model", async () => {
    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: true });
    let sent = "";

    const r = await runBeforeSend(
      argsOfShift(pool, {
        send: async (body) => {
          sent = body;
          return { kind: "sent", idempotencyKey: "k", messageId: "m1" };
        },
      }),
    );

    expect(r.status).toBe("sent");
    expect(sent).toBe("Olá, segue o orçamento");
  });

  it("with the preference OFF the model text is left intact", async () => {


    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: false });
    let sent = "";

    await runBeforeSend(
      argsOfShift(pool, {
        send: async (body) => {
          sent = body;
          return { kind: "sent", idempotencyKey: "k", messageId: "m2" };
        },
      }),
    );

    expect(sent).toBe("Olá — segue o orçamento");
  });

  it("preference is read BEFORE begin — query that fails does not poison the transaction", async () => {
    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: true });

    await runBeforeSend(argsOfShift(pool));

    expect(events.indexOf("le_estilo")).toBeGreaterThan(-1);
    expect(events.indexOf("le_estilo")).toBeLessThan(events.indexOf("connect"));
    expect(events.indexOf("le_estilo")).toBeLessThan(events.indexOf("begin"));
  });

  it("the rewrite enters the trace, with the adjustment turned on and without the body", async () => {
    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: true });

    const r = await runBeforeSend(argsOfShift(pool));

    expect(r.status).toBe("sent");
    const row = r.trace.find((t) => t.gate === "ajustes_de_estilo");
    expect(row, "a reescrita não deixou rastro nenhum").toBeDefined();
    expect(row!.verdict).toBe("pass");
    expect(row!.code).toBe("aplicado");
    expect(row!.detail?.ligados).toBe("sem_travessao_longo");

    expect(JSON.stringify(row)).not.toContain("orçamento");
  });

  it("text without a dash, with the preference turned on, registers `sem_mudanca`", async () => {
    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: true });

    const r = await runBeforeSend(argsOfShift(pool, { body: "Olá, segue o orçamento" }));

    const row = r.trace.find((t) => t.gate === "ajustes_de_estilo");
    expect(row?.verdict).toBe("skipped");
    expect(row?.code).toBe("sem_mudanca");
  });

  it("Failed to read the preference: sending happens and the trace says it was NOT known to ask", async () => {
    const events: Events = [];
    const { pool } = poolFalse(events, { falharNoEstilo: true });
    let sent = "";

    const r = await runBeforeSend(
      argsOfShift(pool, {
        send: async (body) => {
          sent = body;
          return { kind: "sent", idempotencyKey: "k", messageId: "m3" };
        },
      }),
    );

    expect(r.status).toBe("sent");
    expect(sent).toBe("Olá — segue o orçamento");
    const row = r.trace.find((t) => t.gate === "ajustes_de_estilo");
    expect(row?.verdict).toBe("skipped");
    expect(row?.code).toBe("leitura_falhou");

    expect(events).toContain("commit");
    expect(events).not.toContain("rollback");
  });

  it("shipping that is NOT the model does not reflect any style preference", async () => {


    const events: Events = [];
    const { pool } = poolFalse(events, { ligado: true });
    let sent = "";

    const r = await runBeforeSend({
      ...argsOfShift(pool, {
        send: async (body) => {
          sent = body;
          return { kind: "sent", idempotencyKey: "k", messageId: "m4" };
        },
      }),
      enforceInternalVocabulary: undefined,
    });

    expect(sent).toBe("Olá — segue o orçamento");
    expect(events).not.toContain("le_estilo");
    expect(r.status === "sent" && r.trace.some((t) => t.gate === "ajustes_de_estilo")).toBe(false);
  });
});
