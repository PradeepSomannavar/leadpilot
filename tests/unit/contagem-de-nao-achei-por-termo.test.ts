import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { termosSemResultado, type LinhaDeTermo } from "@/lib/ai/agents/uso-de-capacidades";

const ROOT = join(__dirname, "..", "..", "supabase");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");
const CHAIN = readdirSync(join(ROOT, "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(ROOT, "migrations", f), "utf8"))
  .join("\n");


function bodyOfFunction(sql: string, name: string): string | null {
  const re = new RegExp(`create or replace function public\\.${name}\\s*\\(`, "gi");
  let last: string | null = null;
  for (const m of sql.matchAll(re)) {
    const i = (m.index ?? 0) + m[0].length;
    const opening = /\$([a-z_]*)\$/i.exec(sql.slice(i, i + 400));
    if (!opening) continue;
    const end = sql.indexOf(opening[0], i + opening.index + opening[0].length);
    if (end < 0) continue;
    last = sql.slice(m.index, end + opening[0].length);
  }
  return last;
}

describe("today the count only aggregates by tool; then distinguish the term (#484)", () => {
  it("control: both functions exist in the baseline and in the chain", () => {
    for (const name of ["fn_agent_tool_usage", "fn_agent_tool_usage_por_termo"]) {
      expect(bodyOfFunction(BASELINE, name), `${name} sumiu do baseline`).not.toBeNull();
      expect(bodyOfFunction(CHAIN, name), `${name} sumiu da cadeia`).not.toBeNull();
    }
  });

  it("BEFORE: fn_agent_tool_usage aggregates by tool_name and does NOT know term", () => {
    const body = bodyOfFunction(BASELINE, "fn_agent_tool_usage")!;


    expect(body).toMatch(/group\s+by\s+1\b/i);
    expect(body).not.toMatch(/group\s+by\s+1\s*,/i);
    expect(body).not.toMatch(/metadata->>'termo'/);
  });

  it("AFTER: fn_agent_tool_usage_by_term groups by (tool_name, term)", () => {


    for (const source of [BASELINE, CHAIN]) {
      const body = bodyOfFunction(source, "fn_agent_tool_usage_por_termo")!;

      expect(body).toMatch(/metadata->>'termo'/);
      expect(body).toMatch(/group\s+by\s+1\s*,\s*2\b/i);

      expect(body).toMatch(/metadata->>'termo'\s+is\s+not\s+null/i);

      expect(body).toMatch(/metadata->>'success'\s*=\s*'false'/i);
    }
  });

  it("the same access path as 0103: request_id = ai_agent_runs.id", () => {
    const body = bodyOfFunction(BASELINE, "fn_agent_tool_usage_por_termo")!;
    expect(body).toMatch(/a\.request_id\s*=\s*r\.id::text/i);
    expect(body).toMatch(/action\s*=\s*'mcp\.tool_called'/i);
  });
});


function row(over: Partial<LinhaDeTermo> = {}): LinhaDeTermo {
  return { tool_name: "crm_search_products", termo: "iphone", total: 3, falhas: 3, ultima_vez: null, ...over };
}

describe("termsNoResult: the list of what they didn't find", () => {
  it("only terms that failed are included — a term you always think is success", () => {
    const rows = [row({ termo: "iphone" }), row({ termo: "capa", total: 5, falhas: 0 })];
    const list = termosSemResultado(rows);
    expect(list.map((t) => t.termo)).toEqual(["iphone"]);
  });

  it("orders by failures; tie breaks the tie by the rate and the term gives stability", () => {
    const rows = [
      row({ termo: "iphone", total: 10, falhas: 2 }),
      row({ termo: "iphone 15 pro 512", total: 3, falhas: 3 }),
      row({ termo: "fone", total: 4, falhas: 2 }),
    ];
    const list = termosSemResultado(rows);


    expect(list.map((t) => t.termo)).toEqual(["iphone 15 pro 512", "fone", "iphone"]);
  });

  it("carries the failure rate, which separates 'hard term' from 'term that doesn't exist'", () => {
    const [only] = termosSemResultado([row({ total: 4, falhas: 3 })]);
    expect(only?.taxa_de_falha).toBeCloseTo(0.75);
  });

  it("empty list when no one failed", () => {
    expect(termosSemResultado([row({ total: 5, falhas: 0 })])).toEqual([]);
    expect(termosSemResultado([])).toEqual([]);
  });
});
