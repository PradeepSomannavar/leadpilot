import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();


const COLUMNS_OF_STATE = new Set([
  "id",
  "status",
  "published_at",
  "superseded_at",
  "created_at",
  "created_by",
  "provisioning_origin",
]);

function columnsOfTable(sql: string): Set<string> {
  const columns = new Set<string>();


  const block = /CREATE TABLE IF NOT EXISTS "public"\."ai_agent_versions" \((.*?)\)\s*;/s.exec(sql);
  if (block === null) throw new Error("create table de ai_agent_versions não encontrado");
  for (const match of (block[1] as string).matchAll(/^\s+"(\w+)"\s+"?\w+/gm)) {
    columns.add(match[1] as string);
  }

  for (const m of sql.matchAll(/alter table\s+(\w+(?:\.\w+)?)\s*([\s\S]*?);/g)) {
    const table = (m[1] as string).split(".").pop() as string;
    if (table !== "ai_agent_versions") continue;
    for (const add of (m[2] as string).matchAll(/add column if not exists (\w+)/g)) {
      columns.add(add[1] as string);
    }
  }

  return columns;
}


function columnsOfContent(sql: string): string[] {
  return [...columnsOfTable(sql)].filter((c) => !COLUMNS_OF_STATE.has(c)).sort();
}

function columnsProtegidasByTrigger(sql: string): string[] {
  const definitions = [
    ...sql.matchAll(/create or replace function fn_ai_agent_version_content_immutable[\s\S]*?as \$fn\$(.*?)\$fn\$;/gs),
  ];
  if (definitions.length === 0) {
    throw new Error("fn_ai_agent_version_content_immutable não definida no baseline");
  }
  const last = definitions[definitions.length - 1]?.[0] as string;
  return [...last.matchAll(/new\.(\w+)\s+is distinct from old\.\1/g)]
    .map((m) => m[1] as string)
    .sort();
}

describe("immutability trigger × ai_agent_versions content columns", () => {
  const sql = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

  it("the instrument finds what it needs (vacuity guard)", () => {
    const content = columnsOfContent(sql);
    expect(content.length).toBeGreaterThan(20);
    expect(content).toContain("proposal_ai_draft_enabled");
    expect(content).toContain("inbound_debounce_ms");

    expect(content).toContain("skill_names");
  });

  it("new content column without trigger falls (DELETE control)", () => {
    const content = columnsOfContent(sql);
    const protegidas = new Set(columnsProtegidasByTrigger(sql));
    const out = content.filter((c) => !protegidas.has(c));
    expect(out, "colunas de conteúdo ausentes da trigger").toEqual([]);
  });

  it("the two columns of the report are protected by the LAST definition", () => {
    const protegidas = columnsProtegidasByTrigger(sql);
    expect(protegidas).toContain("proposal_ai_draft_enabled");
    expect(protegidas).toContain("inbound_debounce_ms");
  });

  it("trigger does not protect status column (fence does not widen in vain)", () => {
    const protegidas = new Set(columnsProtegidasByTrigger(sql));
    const stateProtected = [...protegidas].filter((c) => COLUMNS_OF_STATE.has(c));
    expect(stateProtected, "coluna de estado entrou na trigger").toEqual([]);
  });
});