import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const MIGRATION = "supabase/migrations/20261019000001_0682_add_tag_atomico_entre_eventos.sql";
const HEADER = "-- ---- o add_tag junta no UPDATE, sob a trava da linha (migration 0682, #2888) ----";
const SCAN = "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----";

const readMigration = () => readFileSync(join(ROOT, MIGRATION), "utf8");
const readBaseline = () => readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");

describe("the atomic add_tag (#2888) in the schema", () => {
  it("control: migration exists and is not empty", () => {
    expect(existsSync(join(ROOT, MIGRATION))).toBe(true);
    expect(readMigration().length).toBeGreaterThan(2000);
  });

  it("⭐ the TWO join functions are born in the migration, one per table", () => {
    const sql = readMigration();
    expect(sql).toMatch(/-- manifest: \S/);
    for (const signature of [
      "create or replace function public.fn_lead_adicionar_etiquetas(\n  p_org uuid,\n  p_lead uuid,\n  p_etiquetas text[]\n)",
      "create or replace function public.fn_contato_adicionar_etiquetas(\n  p_org uuid,\n  p_contato uuid,\n  p_etiquetas text[]\n)",
    ]) {
      expect(sql).toContain(signature);
    }
  });

  it("⭐ the join is INSIDE the UPDATE, with RETURNING — not a list assembled outside", () => {
    const sql = readMigration();

    expect(sql.match(/set tags = coalesce\(tags, '\{\}'::text\[\]\)\n\s*\|\| array\(select unnest\(p_etiquetas\) except select unnest\(coalesce\(tags, '\{\}'::text\[\]\)\)\),/g)).toHaveLength(2);
    expect(sql.match(/returning tags into v_depois;/g)).toHaveLength(2);

    expect(sql.match(/where organization_id = p_org and id = p_(lead|contato)\n\s*returning tags/g)).toHaveLength(2);
  });

  it("⭐ RUN only for service_role, and revoked from public/anon/authenticated", () => {
    const sql = readMigration();


    expect(sql.match(/^security definer$/gm)).toHaveLength(2);
    expect(sql).toContain("from public, anon, authenticated;");
    for (const f of ["fn_lead_adicionar_etiquetas", "fn_contato_adicionar_etiquetas"]) {
      expect(sql).toContain(`revoke all on function public.${f}(uuid, uuid, text[]) from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${f}(uuid, uuid, text[]) to service_role;`);
    }
  });

  it("⭐ the baseline appendix mirrors the migration, without a single difference", () => {
    const migration = readMigration();
    const baseline = readBaseline();

    const body = migration.slice(migration.indexOf(HEADER));
    expect(body.length).toBeGreaterThan(2000);
    expect(
      baseline.includes(body),
      "o corpo da migration não aparece inteiro no baseline — o self-host aplica só o baseline e ficaria sem a junção atômica",
    ).toBe(true);

    expect(baseline.split(body)).toHaveLength(2);
  });

  it("⭐ the block comes BEFORE the anon scan — new function is exposed", () => {
    const baseline = readBaseline();
    const block = baseline.indexOf(HEADER);
    const scan = baseline.indexOf(SCAN);
    expect(block).toBeGreaterThan(-1);
    expect(scan).toBeGreaterThan(-1);
    expect(block).toBeLessThan(scan);
  });

  it("⭐ the action uses both functions — and no longer records a list created in the app", () => {
    const action = readFileSync(join(ROOT, "lib", "automation", "actions", "add-tag.ts"), "utf8");
    expect(action).toContain('"fn_lead_adicionar_etiquetas"');
    expect(action).toContain('"fn_contato_adicionar_etiquetas"');


    expect(action).not.toMatch(/\.from\([^)]*\)\s*\n?\s*\.update\(\{\s*tags/);
  });
});
