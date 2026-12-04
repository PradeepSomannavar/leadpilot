import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { montarPayloadDeUso, usoDeIaSchema, type UsoDeIaDoBanco } from "@/lib/ai/usage/aggregate";

const ROUTE = readFileSync("app/api/v1/ai/usage/route.ts", "utf8");


const MIGRATION = readFileSync("supabase/migrations/20261113183000_9366_uso_de_ia_cache_so_cacheaveis.sql", "utf8");

const RULE = readFileSync("lib/ai/cache-de-prompt.ts", "utf8");
const BASELINE = readFileSync("supabase/baseline.sql", "utf8");
const SIGNATURE = "public.fn_uso_de_ia(uuid, timestamptz, timestamptz, uuid, text)";

function definition(sql: string): string | null {

  const start = sql.lastIndexOf("create or replace function public.fn_uso_de_ia(");
  if (start === -1) return null;
  return sql.slice(start, sql.indexOf("$$;", start) + 3);
}

describe("the route adds up to the bank, not what PostgREST missed", () => {
  it("calls the function and does not look for telemetry, message or event lines", () => {
    expect(ROUTE).toContain('.rpc("fn_uso_de_ia"');
    for (const table of ["llm_calls", "messages", "event_log"]) {
      expect(ROUTE, `a rota voltou a buscar linhas de ${table} para somar em JS`).not.toContain(
        `.from("${table}")`,
      );
    }
  });

  it("the function is the same in migration and in baseline, invoker, and closed to anon", () => {
    const inMigration = definition(MIGRATION);
    expect(inMigration).not.toBeNull();
    expect(definition(BASELINE)).toBe(inMigration);
    expect(inMigration).toMatch(/security invoker/);
    for (const text of [MIGRATION, BASELINE]) {
      expect(text).toContain(`revoke execute on function ${SIGNATURE}\n  from public, anon;`);
    }
  });

  it("appendix enters before anon scan", () => {
    const block = BASELINE.indexOf("(migration 0586) ----");
    expect(block).toBeGreaterThan(-1);
    expect(block).toBeLessThan(BASELINE.search(/^-- ---- VARREDURA anon:/m));
  });



  it("turn only counts agent_turn that worked, and does not inherit the purpose filter", () => {
    const body = definition(MIGRATION) ?? "";
    const cte = (name: string) => {
      const start = body.indexOf(`  ${name} as (`);
      return start === -1 ? "" : body.slice(start, body.indexOf("\n  ),", start));
    };
    const jobs = cte("jobs_de_turno");
    const shifts = cte("turnos");
    expect(jobs, "a chamada agent_turn que falhou (status 'erro') virava turno").toMatch(
      /c\.status = 'ok'/,
    );
    expect(jobs, "o follow-up (followup_turn, #3897) deixou de contar como turno").toMatch(
      /c\.purpose in \('agent_turn', 'followup_turn'\)/,
    );
    for (const [name, excerpt] of [["jobs_de_turno", jobs], ["turnos", shifts]] as const) {
      expect(excerpt, `${name} sumiu da função`).toMatch(/from public\.llm_calls c/);
      expect(excerpt, `${name} filtra por purpose: o custo do turno deixa de ser o do job`).not.toMatch(
        /p_purpose/,
      );
    }
    expect(shifts, "o custo do turno só pode filtrar o agente pelo job").not.toMatch(/p_agent_id/);
  });
});

const zero = {
  chamadas: 0,
  custo_cents: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  chamadas_cacheaveis: 0,
  input_tokens_cacheaveis: 0,
  cache_read_tokens_cacheaveis: 0,
  p50_latency_ms: 0,
  p95_latency_ms: 0,
};

const range = { from: new Date("2026-09-01T00:00:00Z"), to: new Date("2026-09-03T00:00:00Z") };

describe("montarPayloadDeUso", () => {
  const use: UsoDeIaDoBanco = {
    totais: {
      ...zero,
      chamadas: 1500,
      custo_cents: 300,
      input_tokens: 10_000,
      output_tokens: 2_000,
      cache_read_tokens: 6_000,
      chamadas_cacheaveis: 1500,
      input_tokens_cacheaveis: 10_000,
      cache_read_tokens_cacheaveis: 6_000,
      p50_latency_ms: 800,
      p95_latency_ms: 4000,
      turnos: 40,
      custo_dos_turnos_cents: 200,
    },
    dias: [
      { ...zero, dia: "2026-09-03", chamadas: 1500, custo_cents: 300, input_tokens: 10_000, output_tokens: 2_000, p50_latency_ms: 800, p95_latency_ms: 4000 },
    ],
    purposes: [
      { ...zero, purpose: "agent_turn", chamadas: 1200 },
      { ...zero, purpose: "intent_router", chamadas: 300 },
    ],
    inbounds: { "2026-09-02": 10, "2026-09-03": 30 },
    handoffs: { "2026-09-03": 3 },
  };

  it("the most recent day of the period appears with the bank total", () => {
    const p = montarPayloadDeUso(use, range);
    expect(p.series.cost_cents).toEqual([
      { day: "2026-09-01", value: 0 },
      { day: "2026-09-02", value: 0 },
      { day: "2026-09-03", value: 300 },
    ]);
    expect(p.totals.invocations).toBe(1500);
    expect(p.totals.total_tokens).toBe(12_000);
  });

  it("separates shift calls and calculates cost per shift and cache rate", () => {
    const p = montarPayloadDeUso(use, range);
    expect(p.totals.agent_turns).toBe(40);
    expect(p.totals.avg_cost_per_turn_cents).toBe(5);
    expect(p.totals.cache_hit_rate).toBe(0.6);
    expect(p.by_kind).toEqual({ agent_turn: 1200, intent_router: 300 });
  });

  it("cache rate DOES NOT count calls that the provider never stores (#4362)", () => {
    const p = montarPayloadDeUso(
      {
        ...use,
        totais: {
          ...zero,
          chamadas: 328,
          custo_cents: 900,
          input_tokens: 304_400,
          cache_read_tokens: 25_000,
          chamadas_cacheaveis: 10,
          input_tokens_cacheaveis: 50_000,
          cache_read_tokens_cacheaveis: 25_000,
          turnos: 10,
          custo_dos_turnos_cents: 900,
        },
      },
      range,
    );
    expect(p.totals.cache_hit_rate).toBe(0.5);
    expect(p.totals.cache_hit_rate).not.toBe(0.0821);

    expect(p.totals.input_tokens).toBe(304_400);
    expect(p.totals.cache_read_tokens).toBe(25_000);
    expect(p.totals.cacheable_invocations).toBe(10);
  });

  it("without cacheable call in the period the rate is 0, not a division by zero", () => {
    const p = montarPayloadDeUso(
      {
        ...use,
        totais: {
          ...zero,
          chamadas: 300,
          input_tokens: 90_000,
          cache_read_tokens: 400,
          turnos: 0,
          custo_dos_turnos_cents: 0,
        },
      },
      range,
    );
    expect(p.totals.cache_hit_rate).toBe(0);
    expect(p.totals.cacheable_invocations).toBe(0);
  });

  it("migration and ruler in TypeScript cut by the SAME number", () => {
    const inRule = /MIN_TOKENS_DE_ENTRADA_PARA_CACHE = (\d+)/.exec(RULE)?.[1];
    expect(inRule).toBe("1024");
    expect(MIGRATION).toContain(`input_tokens >= ${inRule}`);
    expect(MIGRATION, "os três campos do recorte saíram do agregado").toContain("input_tokens_cacheaveis");
    expect(MIGRATION).toContain("cache_read_tokens_cacheaveis");
    expect(MIGRATION).toContain("chamadas_cacheaveis");
  });

  it("the pass rate uses all inbounds for the period", () => {
    const p = montarPayloadDeUso(use, range);
    expect(p.totals.handoff_rate).toBe(0.075);
    expect(p.series.handoff_rate.map((d) => d.value)).toEqual([0, 0, 0.1]);
  });

  it("without a shift, the cost per shift is zero — never an invented zero", () => {
    const p = montarPayloadDeUso({ ...use, totais: { ...use.totais, turnos: 0 } }, range);
    expect(p.totals.avg_cost_per_turn_cents).toBeNull();
  });

  it("a number arriving as text is converted, not rejected", () => {
    const raw = { ...use, totais: { ...use.totais, custo_cents: "300.5" } };
    expect(usoDeIaSchema.parse(raw).totais.custo_cents).toBe(300.5);
  });
});
