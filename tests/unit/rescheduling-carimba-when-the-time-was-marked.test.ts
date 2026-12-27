import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(ROOT, "migrations", "20261004110000_0536_remarcacao_carimba_o_horario.sql"),
  "utf8",
);


const SCAN = /^-- ---- VARREDURA anon:/m;


function withoutComments(sql: string): string {
  return sql
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
}

const COLUMN = "add column if not exists starts_at_marked_at timestamptz";
const GUARD = "if new.starts_at is distinct from old.starts_at then";
const STAMP = "new.starts_at_marked_at := clock_timestamp();";
const TRIGGER = "create trigger trg_starts_at_marked_at";
const BLOCK = "-- ---- a remarcação carimba quando o horário foi marcado (migration 0536) ----";

describe("reschedule stamps when the appointment was booked (#2230)", () => {
  it("the instrument finds what it needs to find (vacuity guard)", () => {


    expect(MIGRATION.split("\n")[0]).toMatch(/^-- manifest: \S/);
    expect(SCAN.test(BASELINE), "bloco da varredura anon não encontrado").toBe(true);
    expect(BASELINE.indexOf(BLOCK)).toBeGreaterThan(0);
    expect(BASELINE.indexOf(TRIGGER)).toBeGreaterThan(0);
  });

  it.each([
    ["a migration", MIGRATION],
    ["o baseline", BASELINE],
  ])("%s declares column and trigger", (name, artefato) => {
    const sql = withoutComments(artefato);
    expect(sql).toContain(COLUMN);
    expect(sql).toContain("create or replace function public.fn_starts_at_marked_at()");
    expect(sql).toContain(TRIGGER);


    expect(sql).toMatch(/before update of starts_at on public\.calendar_appointments/);
  });

  it.each([
    ["a migration", MIGRATION],
    ["o baseline", BASELINE],
  ])("%s uses the guard `is distinct from` — naming the column in the SET is not changing it", (name, artefato) => {
    const sql = withoutComments(artefato);
    expect(sql).toContain(GUARD);
    expect(sql).toContain(STAMP);

    expect(sql.indexOf(GUARD)).toBeLessThan(sql.indexOf(STAMP));

    expect(sql).toContain("return new;");
  });

  it("the baseline block is BEFORE the anon scan — the new function is born cured", () => {
    const scan = BASELINE.search(SCAN);
    expect(scan).toBeGreaterThan(0);
    expect(BASELINE.indexOf(BLOCK)).toBeLessThan(scan);

    expect(BASELINE.indexOf(TRIGGER)).toBeLessThan(scan);
  });

  it("the column has no backfill — the never-remarked line goes under `created_at`", () => {
    expect(withoutComments(MIGRATION)).not.toMatch(/update\s+public\.calendar_appointments/i);
    expect(BASELINE).not.toMatch(/\bset\s+starts_at_marked_at/i);
  });

  it("the migration number and stamp are unique", () => {
    const files = readdirSync(join(ROOT, "migrations")).filter((f) => f.endsWith(".sql"));
    const sameStamp = files.filter((f) => f.startsWith("20261004110000_"));
    const sameNumber = files.filter((f) => /^\d{14}_0536_/.test(f));
    expect(sameStamp).toEqual(["20261004110000_0536_remarcacao_carimba_o_horario.sql"]);
    expect(sameNumber).toEqual(sameStamp);
  });
});
