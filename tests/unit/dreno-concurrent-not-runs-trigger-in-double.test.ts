import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: {} }));

import { registerHandler } from "@/lib/event-log/dispatcher";
import { drainEventLog, type EscopoDoDreno } from "@/lib/event-log/drain";

type Row = Record<string, unknown>;
type Filter = (l: Row) => boolean;


function filterOr(expr: string): Filter {
  const parts = expr.split(",").map((p) => p.split("."));
  return (l) =>
    parts.some(([col, op, ...rest]) => {
      const v = rest.join(".");
      if (op === "is" && v === "null") return l[col!] == null;
      if (op === "lte") return l[col!] != null && String(l[col!]) <= v;
      throw new Error(`or não suportado: ${expr}`);
    });
}

function database(tables: Record<string, Row[]>, beforeDoClaim?: () => Promise<unknown>) {
  let intromissao = beforeDoClaim;
  function from(table: string) {
    const filters: Filter[] = [];
    let patch: Row | null = null;
    let columns: string | null = null;
    let order: { col: string; asc: boolean } | null = null;
    let ceiling = Infinity;
    const q: Record<string, unknown> = {
      select: (c: string) => ((columns = c), q),
      update: (p: Row) => ((patch = p), q),
      insert: async () => ({ data: null, error: null }),
      eq: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
      neq: (c: string, v: unknown) => (filters.push((l) => l[c] !== v), q),
      lt: (c: string, v: unknown) => (filters.push((l) => String(l[c]) < String(v)), q),
      in: (c: string, v: unknown[]) => (filters.push((l) => v.includes(l[c])), q),
      or: (expr: string) => (filters.push(filterOr(expr)), q),
      order: (col: string, o: { ascending: boolean }) => ((order = { col, asc: o.ascending }), q),
      limit: (n: number) => ((ceiling = n), q),
      maybeSingle: async () => ({ data: null, error: null }),
      then: async (resolve: (r: unknown) => void) => {
        if (patch?.status === "processing" && intromissao) {
          const time = intromissao;
          intromissao = undefined;
          await time();
        }
        let rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
        if (patch) for (const l of rows) Object.assign(l, patch);
        if (order) {
          const { col, asc } = order;
          rows = [...rows].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
        }
        const pick = (l: Row) =>
          columns
            ? Object.fromEntries(columns.split(",").map((c) => [c.trim(), structuredClone(l[c.trim()])]))
            : structuredClone(l);
        resolve({ data: rows.slice(0, ceiling).map(pick), error: null });
      },
    };
    return q;
  }
  return { from } as never;
}

const RETURN = "followup-gatilho-retorno.v1";
const rodadas: Record<string, number> = {};

beforeAll(() => {
  for (const key of [RETURN, "ai-sentiment.v1"]) {
    registerHandler({
      key,
      naOrgParada: "roda",
      events: ["message.received"],
      async handle() {
        rodadas[key] = (rodadas[key] ?? 0) + 1;
        return { consumer_key: key, status: "ok" };
      },
    });
  }
});

const SCOPE: EscopoDoDreno = { organizationId: "org-1", handlers: [RETURN] };

function scenario(eventType = "message.received") {
  for (const k of Object.keys(rodadas)) delete rodadas[k];
  return {
    event_log: [
      {
        id: "e1",
        organization_id: "org-1",
        event_type: eventType,
        entity_kind: "message",
        entity_id: "msg-1",
        payload: { contact_id: "contato-1" },
        metadata: {},
        consumed_by: [] as string[],
        attempts: 0,
        status: "pending",
        next_attempt_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ],
    organizations: [{ id: "org-1", status: "active" }],
  };
}

describe("drain that read before another drain dropped the line", () => {
  it.each([
    ["o laço do worker (global)", undefined],
    ["outro dreno escopado", SCOPE],
  ])("%s does not rotate the trigger that the scope has already rotated", async (name, scopeDoLate) => {
    const tables = scenario();
    const webhook = database(tables);
    const late = database(tables, () => drainEventLog(webhook, { escopo: SCOPE }));

    await drainEventLog(late, { escopo: scopeDoLate });

    expect(rodadas[RETURN], "o gatilho-retorno rodou em dobro para o mesmo evento").toBe(1);
    const [row] = tables.event_log;
    expect(row!.consumed_by).toContain(RETURN);
    if (!scopeDoLate) {
      expect(rodadas["ai-sentiment.v1"]).toBe(1);
      expect(row!.status).toBe("done");
    }
  });
});

describe("drain that read before another drain postpone the line", () => {
  afterEach(() => vi.useRealTimers());

  for (const result of ["retry", "error"] as const) {
    it.each([false, true])(
      `${result}: respects the new deadline (delayed drain scoped: %s)`,
      async (scoped) => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-01-15T12:00:00.000Z"));
        const key = `teste-prazo-${result}-${scoped}`;
        let calls = 0;
        registerHandler({
          key,
          naOrgParada: "roda",
          events: [key],
          async handle() {
            calls += 1;
            return calls === 1
              ? {
                  consumer_key: key,
                  status: result,
                  retry_at: "2026-01-15T13:00:00.000Z",
                  detail: "indisponibilidade transitória",
                }
              : { consumer_key: key, status: "ok" };
          },
        });
        const tables = scenario(key);
        const first = database(tables);
        const late = database(tables, () => drainEventLog(first));

        const summary = await drainEventLog(late, {
          escopo: scoped ? { organizationId: "org-1", handlers: [key] } : undefined,
        });

        const row = tables.event_log[0]!;
        expect(calls, "o claim não pode ignorar o adiamento do primeiro dreno").toBe(1);
        expect(row.status).toBe("pending");
        expect(row.attempts).toBe(result === "error" ? 1 : 0);
        expect(row.consumed_by).toEqual([]);
        expect(summary.done).toBe(0);
        expect(summary.retried).toBe(0);
        const deadline = String(row.next_attempt_at);
        expect(new Date(deadline).getTime()).toBeGreaterThan(Date.now());



        vi.setSystemTime(new Date(new Date(deadline).getTime() - 1));
        await drainEventLog(first);
        expect(calls).toBe(1);
        vi.setSystemTime(new Date(deadline));
        await drainEventLog(first);
        expect(calls).toBe(2);
        expect(row.status).toBe("done");
        expect(row.consumed_by).toContain(key);
      },
    );
  }
});
