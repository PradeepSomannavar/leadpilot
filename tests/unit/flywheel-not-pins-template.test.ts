import { describe, expect, it, vi } from "vitest";

const calls: Array<Record<string, unknown>> = [];

vi.mock("../../lib/agent-engine/edge/llm/run-model-call", () => ({
  runModelCall: vi.fn(async (poolLocal: unknown, cfg: unknown, input: Record<string, unknown>) => {
    calls.push(input);
    const isJudge = input.purpose === "flywheel_judge";
    return {


      provider: "openrouter",
      model: "anthropic/claude-haiku-4.5",
      result: {
        text: isJudge
          ? '{"verdict":"no","missing_facts":["o lead tem CNPJ"]}'
          : '{"content":"Nunca apague fato de outro assunto ao consolidar.","scope":"agent"}',
      },
    };
  }),
}));

const SHIFT = {
  job_id: "0000000a-0000-4000-8000-000000000001",
  organization_id: "org-1",
  contact_id: "contato-1",
};


function poolFalse() {
  const inserts: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("from job_queue")) return { rows: [SHIFT], rowCount: 1 };
    if (sql.includes("from messages")) {
      return { rows: [{ direction: "inbound", body: "meu CNPJ é 00.000.000/0001-00" }], rowCount: 1 };
    }
    if (sql.includes("from lead_notes")) return { rows: [], rowCount: 0 };
    if (sql.includes("from lead_checkpoints")) return { rows: [], rowCount: 0 };
    if (sql.includes("insert into flywheel_judge_verdicts")) {
      inserts.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("insert into flywheel_distiller_proposals")) {
      inserts.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, inserts };
}

const LOG = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never;

describe("live flywheel", () => {
  it("does not ask for any model: let the installation resolve it, at BOTH points", async () => {
    calls.length = 0;
    const { pool } = poolFalse();
    const { runFlywheelOnce } = await import("../../lib/agent-engine/flywheel/live");

    await runFlywheelOnce(pool, {} as never, { limit: 1, log: LOG });

    expect(calls.map((c) => c.purpose)).toEqual(["flywheel_judge", "flywheel_distiller"]);
    for (const c of calls) {
      expect(c.model, `o ponto ${String(c.purpose)} fixou modelo`).toBeUndefined();
    }
  });

  it("writes to the verdict the provider and model that the call actually used", async () => {
    calls.length = 0;
    const { pool, inserts } = poolFalse();
    const { runFlywheelOnce } = await import("../../lib/agent-engine/flywheel/live");

    await runFlywheelOnce(pool, {} as never, { limit: 1, log: LOG });

    const verdict = inserts.find((i) => i.sql.includes("flywheel_judge_verdicts"));
    expect(verdict, "nenhum veredito foi gravado").toBeDefined();


    expect(verdict?.params[6]).toBe("openrouter");
    expect(verdict?.params[7]).toBe("anthropic/claude-haiku-4.5");
  });
});
