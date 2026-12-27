import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<Record<string, unknown>> = [];

vi.mock("../../lib/agent-engine/edge/llm/run-model-call", () => ({
  runModelCall: vi.fn(async (poolLocal: unknown, cfg: unknown, input: Record<string, unknown>) => {
    calls.push(input);
    return { provider: "anthropic", model: "claude-haiku-4-5", result: { text: '{"verdict":"yes"}' } };
  }),
}));

import { runFlywheelLoop, runFlywheelOnce } from "../../lib/agent-engine/flywheel/live";

const HOUR = 3_600_000;

interface Shift {
  job_id: string;
  organization_id: string;
  contact_id: string;
  idadeMs: number;
}

function shift(n: number, contact: string, ageMs: number): Shift {
  return { job_id: `0000000${n}-0000-4000-8000-000000000000`, organization_id: "org-1", contact_id: contact, idadeMs: ageMs };
}

function poolFalse(shifts: Shift[]) {
  const julgados = new Set<string>();
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("from job_queue")) {
      queries.push({ sql, params });
      let ls = [...shifts].sort((a, b) => a.idadeMs - b.idadeMs);
      const windowS = params[1] as number | null;
      if (/make_interval\(secs => \$2/.test(sql) && windowS !== null) {
        ls = ls.filter((t) => t.idadeMs < windowS * 1000);
      }
      const postNotExists = sql.search(/not exists \(\s*select 1 from flywheel_judge_verdicts/);
      const notJulgados = () => (ls = ls.filter((t) => !julgados.has(t.job_id)));
      const beforeDoDistinct = postNotExists >= 0 && postNotExists < sql.indexOf(") t");
      if (beforeDoDistinct) notJulgados();
      if (/distinct on \(j\.contact_id\)/.test(sql)) {
        const seen = new Set<string>();
        ls = ls.filter((t) => !seen.has(t.contact_id) && seen.add(t.contact_id));
      }
      if (postNotExists >= 0 && !beforeDoDistinct) notJulgados();
      return { rows: ls.slice(0, params[0] as number), rowCount: ls.length };
    }
    if (sql.includes("insert into flywheel_judge_verdicts")) {
      const id = params[2] as string;
      const newValue = !julgados.has(id);
      julgados.add(id);
      return { rows: [], rowCount: newValue ? 1 : 0 };
    }
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, consultas: queries };
}

const LOG = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as never;
const juizes = () => calls.filter((c) => c.purpose === "flywheel_judge");

beforeEach(() => {
  calls.length = 0;
});

describe("flywheel — the judge is only paid for shifts that have not yet been judged", () => {
  it("second round without new shift: zero model calls", async () => {
    const shifts = [shift(1, "c-1", HOUR), shift(2, "c-2", 2 * HOUR)];
    const { pool } = poolFalse(shifts);

    const first = await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(first.judged, "controle: a primeira rodada julga os dois").toBe(2);
    expect(juizes()).toHaveLength(2);

    calls.length = 0;
    await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(juizes(), "o juiz foi pago de novo por turnos que já têm veredito").toHaveLength(0);

    calls.length = 0;

    shifts.push(shift(3, "c-1", 0));
    await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(juizes().map((c) => c.jobId)).toEqual([shift(3, "c-1", 0).job_id]);
  });

  it("one turn per contact: two turns of the same contact would give the same material", async () => {
    const { pool } = poolFalse([shift(1, "c-1", HOUR), shift(2, "c-1", 2 * HOUR)]);

    await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(juizes().map((c) => c.jobId)).toEqual([shift(1, "c-1", 0).job_id]);

    calls.length = 0;

    await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(juizes()).toHaveLength(0);
  });

  it("the shift outside the window is not dug up", async () => {
    const { pool } = poolFalse([shift(1, "c-1", HOUR), shift(2, "c-2", 30 * HOUR)]);

    await runFlywheelOnce(pool, {} as never, { limit: 10, log: LOG, janelaMs: 12 * HOUR });
    expect(juizes().map((c) => c.jobId)).toEqual([shift(1, "c-1", 0).job_id]);
  });

  it("the scheduled loop passes 2× the interval as window", async () => {
    vi.useFakeTimers();
    try {
      const { pool, consultas: queries } = poolFalse([]);
      const stop = new AbortController();
      const loop = runFlywheelLoop(pool, {} as never, { intervalMs: 6 * HOUR, limit: 10, log: LOG }, stop.signal);
      await vi.advanceTimersByTimeAsync(6 * HOUR);
      stop.abort();
      await loop;
      expect(queries).toHaveLength(1);
      expect(queries[0]!.params[1], "a janela, em segundos").toBe((12 * HOUR) / 1000);
    } finally {
      vi.useRealTimers();
    }
  });
});
