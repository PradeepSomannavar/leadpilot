import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRATIONS = path.join(process.cwd(), "supabase", "migrations");

type Violation = { arquivo: string; constraint: string; criadaEm: string };


function withoutComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((row) => {
      const i = row.indexOf("--");
      return i === -1 ? row : row.slice(0, i);
    })
    .join("\n");
}

const ADD = /\badd\s+constraint\s+(?:if\s+not\s+exists\s+)?"?([a-z0-9_]+)"?/gi;
const NAMED = /\bconstraint\s+"?([a-z0-9_]+)"?\s+(?:check|unique|primary|foreign|exclude)\b/gi;
const CREATE_TABLE = /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(/gi;
const WORDS_THAT_NOT_ARE_COLUMN = new Set([
  "constraint", "primary", "unique", "foreign", "check", "exclude", "like",
]);

function namesAutomatic(sql: string): string[] {
  const names: string[] = [];
  for (const m of sql.matchAll(CREATE_TABLE)) {
    const table = m[1]!;
    let depth = 1;
    let end = m.index! + m[0].length;
    while (end < sql.length && depth > 0) {
      if (sql[end] === "(") depth++;
      else if (sql[end] === ")") depth--;
      end++;
    }
    const body = sql.slice(m.index! + m[0].length, end - 1);

    const columns: string[] = [];
    let level = 0;
    let start = 0;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === "(") level++;
      else if (body[i] === ")") level--;
      else if (body[i] === "," && level === 0) {
        columns.push(body.slice(start, i));
        start = i + 1;
      }
    }
    columns.push(body.slice(start));
    for (const col of columns) {
      const name = /^\s*"?([a-z0-9_]+)"?\s+[a-z]/i.exec(col)?.[1]?.toLowerCase();
      if (!name || WORDS_THAT_NOT_ARE_COLUMN.has(name)) continue;
      if (/\bcheck\s*\(/i.test(col) && !/\bconstraint\b/i.test(col)) {
        names.push(`${table}_${name}_check`);
      }
    }
  }
  return names;
}


function protectedValue(sql: string, name: string, position: number): boolean {
  const before = sql.slice(0, position);
  if (new RegExp(`\\bdrop\\s+constraint\\s+(?:if\\s+exists\\s+)?"?${name}"?\\b`, "i").test(before)) {
    return true;
  }
  const opens = before.search(/do\s+\$\$(?![\s\S]*do\s+\$\$)/i);
  const closesBefore = before.search(/end\s*;?\s*\$\$(?![\s\S]*end\s*;?\s*\$\$)/i);
  if (opens === -1 || closesBefore > opens) return false;
  const after = sql.slice(position);
  const end = after.search(/end\s*;?\s*\$\$/i);
  const block = sql.slice(opens, end === -1 ? sql.length : position + end);
  if (/exception\s+when\s+duplicate_object/i.test(block)) return true;
  return new RegExp(`conname\\s*=\\s*'${name}'`, "i").test(sql.slice(opens, position));
}


function violations(chain: Array<{ arquivo: string; sql: string }>): Violation[] {
  const existing = new Map<string, string>();
  const achados: Violation[] = [];
  for (const { arquivo: file, sql: bruto } of chain) {
    const sql = withoutComments(bruto);
    for (const m of sql.matchAll(ADD)) {
      const name = m[1]!;
      const createdIn = existing.get(name);
      if (createdIn !== undefined && !protectedValue(sql, name, m.index!)) {
        achados.push({ arquivo: file, constraint: name, criadaEm: createdIn });
      }
    }
    for (const m of [...sql.matchAll(ADD), ...sql.matchAll(NAMED)]) {
      if (!existing.has(m[1]!)) existing.set(m[1]!, file);
    }
    for (const name of namesAutomatic(sql)) {
      if (!existing.has(name)) existing.set(name, `${file} (nome automático)`);
    }
  }
  return achados;
}

function chainReal(): Array<{ arquivo: string; sql: string }> {
  return readdirSync(DIR_MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))


    .sort()
    .map((file) => ({ arquivo: file, sql: readFileSync(path.join(DIR_MIGRATIONS, file), "utf8") }));
}

describe("recreating an existing constraint overturns the previous one before", () => {
  it("positive control: the parser sees the string and the automatic name of 0050", () => {
    const chain = chainReal();


    expect(chain.length).toBeGreaterThan(200);
    const adds = chain.reduce((n, { sql }) => n + [...withoutComments(sql).matchAll(ADD)].length, 0);
    expect(adds).toBeGreaterThan(100);
    const zero050 = chain.find((c) => c.arquivo.includes("_0050_"));
    expect(zero050, "a 0050 sumiu da pasta").toBeTruthy();
    expect(namesAutomatic(withoutComments(zero050!.sql))).toContain("agent_inbox_items_kind_check");
  });

  it("liveness control: the checker fails the defect and accepts the three protections", () => {
    const creation = {
      arquivo: "0001_cria.sql",
      sql: "create table public.t (id int, kind text not null check (kind in ('a')));",
    };
    const withoutDrop = "alter table public.t add constraint t_kind_check check (kind in ('a','b'));";

    expect(
      violations([creation, { arquivo: "0002_recria.sql", sql: `-- drop constraint if exists t_kind_check\n${withoutDrop}` }]),
    ).toEqual([{ arquivo: "0002_recria.sql", constraint: "t_kind_check", criadaEm: "0001_cria.sql (nome automático)" }]);

    const protections = [
      `alter table public.t drop constraint if exists t_kind_check;\n${withoutDrop}`,
      `do $$ begin\n${withoutDrop}\nexception when duplicate_object then null; end $$;`,
      `do $$ begin if not exists (select 1 from pg_constraint where conname = 't_kind_check') then\n${withoutDrop}\nend if; end $$;`,
    ];
    for (const sql of protections) {
      expect(violations([creation, { arquivo: "0002_recria.sql", sql }]), sql).toEqual([]);
    }


    const otherBlock =
      "do $$ begin alter table public.t add constraint outra check (true);\nexception when duplicate_object then null; end $$;\n" +
      withoutDrop;
    expect(violations([creation, { arquivo: "0002_recria.sql", sql: otherBlock }])).toHaveLength(1);
  });

  it("no migration recreates existing constraint without dropping it first", () => {
    const achados = violations(chainReal()).map(
      (v) => `${v.arquivo}: add constraint ${v.constraint} sem drop antes (ela já existe desde ${v.criadaEm})`,
    );
    expect(
      achados,
      "Num banco que segue a cadeia, este add falha com 42710 (already exists) e " +
        "nenhuma migration posterior roda. Ponha `alter table … drop constraint if exists <nome>;` " +
        "antes do add, no mesmo arquivo.",
    ).toEqual([]);
  });
});
