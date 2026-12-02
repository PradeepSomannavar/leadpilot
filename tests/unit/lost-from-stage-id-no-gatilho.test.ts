import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20260926150000_0426_motivo_de_perda_com_categoria.sql"),
  "utf8",
);
const MANIFEST = readFileSync(join(process.cwd(), "supabase", "migrations", "MANIFEST.md"), "utf8");
const TYPES = readFileSync(join(process.cwd(), "lib", "database.types.ts"), "utf8");


function bodyTrigger(sql: string): string {
  expect(sql).toContain("fn_crm_lead_close_on_stage");
  const a = sql.lastIndexOf("  if v_is_won then");
  const b = sql.indexOf("  return new;", a);
  expect(a, "corpo do gatilho não encontrado").toBeGreaterThan(-1);
  expect(b, "fim do corpo do gatilho não encontrado").toBeGreaterThan(a);
  return sql
    .slice(a, b + "  return new;".length)
    .split("\n")
    .map((row) => row.replace(/--.*$/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("lost_from_stage_id written by trigger (#1537)", () => {
  it("baseline and migration run the SAME body — new installation does not differ", () => {
    expect(bodyTrigger(MIGRATION)).toBe(bodyTrigger(BASELINE));
  });

  it("the origin is only born in the transition to `lost`, preserving what was already there", () => {
    for (const sql of [BASELINE, MIGRATION]) {
      expect(sql).toContain(
        "new.lost_from_stage_id := coalesce(new.lost_from_stage_id, old.stage_id);",
      );
      expect(sql).toContain("if tg_op = 'UPDATE' and old.status is distinct from 'lost' then");
    }
  });

  it("reopening resets the origin — open business has no loss stage", () => {
    const body = bodyTrigger(MIGRATION);
    expect(body).toContain(
      "new.status := 'open'; new.closed_at := null; new.lost_from_stage_id := null;",
    );
    expect(bodyTrigger(BASELINE)).toContain(
      "new.status := 'open'; new.closed_at := null; new.lost_from_stage_id := null;",
    );
  });

  it("the column exists in THREE places of the triple", () => {
    expect(MIGRATION).toContain("add column if not exists lost_from_stage_id uuid");
    expect(BASELINE).toContain("add column if not exists lost_from_stage_id uuid");
    expect(MANIFEST).toContain("0426_motivo_de_perda_com_categoria");


    expect(TYPES.match(/lost_from_stage_id\??:/g) ?? []).toHaveLength(3);
    expect(TYPES).toContain('foreignKeyName: "fk_crm_leads_lost_from_stage"');
  });

  it("the validation trigger reads the LABEL of the two lost_reasons formats", () => {
    for (const sql of [BASELINE, MIGRATION]) {
      expect(sql).toContain("jsonb_typeof(e) = 'object'");
      expect(sql).toContain("nullif(e ->> 'label', '')");
      expect(sql).toContain("nullif(e #>> '{}', '')");
    }
  });
});
