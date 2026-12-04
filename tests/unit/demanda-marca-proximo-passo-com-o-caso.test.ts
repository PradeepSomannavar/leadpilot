import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "supabase");
const MANIFEST = readFileSync(join(ROOT, "migrations", "MANIFEST.md"), "utf8");
const BASELINE = readFileSync(join(ROOT, "baseline.sql"), "utf8");


const migration = (() => {
  const name = readdirSync(join(ROOT, "migrations"))
    .filter((f) => /_0505_demanda_marca_proximo_passo_com_o_caso\.sql$/.test(f))
    .sort()
    .at(-1);
  return name ? { nome: name, sql: readFileSync(join(ROOT, "migrations", name), "utf8") } : null;
})();


function excerptUpdate(sql: string): string {
  const i = sql.indexOf("update public.demandas");
  if (i === -1) return "";
  const end = sql.indexOf("return new;", i);
  return sql.slice(i, end === -1 ? undefined : end);
}

function bodyOf(sql: string, fn: string): string | null {


  const search = new RegExp(`create or replace function public\\.${fn}\\b`);
  const i = sql.search(search);
  if (i === -1) return null;
  const opens = /\$[a-z_]*\$/i.exec(sql.slice(i, i + 600));
  if (!opens) return null;
  const end = sql.indexOf(opens[0], i + opens.index + opens[0].length);
  if (end === -1) return null;
  return sql
    .slice(i, end + opens[0].length)
    .replace(/--.*$/gm, "")
    .replace(/\$[a-z_]*\$/g, "$$")
    .replace(/\s+/g, " ")
    .replace(/\s*([(),])\s*/g, "$1")
    .trim();
}

const FN = "fn_demanda_marca_proximo_passo_com_o_caso";

describe("the closed case demand gets the next step (fix 0505 · #2035)", () => {
  it("migration 0505 exists (sabotage: deleting the file drops this case)", () => {
    expect(migration, "migration 0505 ausente da cadeia").not.toBeNull();
  });

  it("is ONLY described in `-- manifest:` of the .sql itself (doctrine 02/10/2026)", () => {
    expect(migration?.sql ?? "").toMatch(/^-- manifest: .{40,}/m);
    expect(MANIFEST).not.toContain("0505_demanda_marca_proximo_passo_com_o_caso");
  });

  describe("trigger in agent_cases", () => {
    it("creates trigger function and revokes it from public/anon/authenticated", () => {
      const fn = migration?.sql ?? "";
      expect(fn).toMatch(new RegExp(`create or replace function public\\.${FN}\\(\\)`));
      expect(fn).toMatch(/returns trigger/);
      expect(fn).toMatch(/security definer/);
      expect(fn).toMatch(new RegExp(`revoke execute on function public\\.${FN}\\(\\) from public, anon;`));
      expect(fn).toMatch(new RegExp(`revoke execute on function public\\.${FN}\\(\\) from authenticated;`));
    });

    it("fires AFTER the status changes, when the case reaches resolved|cancelled", () => {
      const fn = migration?.sql ?? "";
      expect(fn).toMatch(/after update of status on public\.agent_cases/);
      expect(fn).toMatch(
        /old\.status is distinct from new\.status\s+and new\.status in \('resolved','cancelled'\)/,
      );
      expect(fn).toMatch(new RegExp(`execute function public\\.${FN}\\(\\);`));
    });

    it("DO NOT touch the case that is just escalated (problem is still being worked on)", () => {
      const when = /when \([^)]*new\.status in \(([^)]*)\)/i.exec(migration?.sql ?? "");
      expect(when).not.toBeNull();
      expect(when![1]).not.toContain("escalated");
    });
  });

  describe("What the demand update does — and what it deliberately DOESN’T do", () => {
    it("fill in the next step with the same gesture as fn_service_status, by agent_case_id", () => {
      const up = excerptUpdate(migration?.sql ?? "");
      expect(up, "update em demandas não encontrado").not.toBe("");
      expect(up).toContain(
        "set proximo_passo = 'Revisar o caso encerrado e registrar o desfecho da demanda'",
      );
      expect(up).toMatch(/organization_id\s*=\s*new\.organization_id/);
      expect(up).toMatch(/agent_case_id\s*=\s*new\.id/);
    });

    it("DOES NOT decide the outcome: state, outcome and closed_em remain untouched", () => {
      const up = excerptUpdate(migration?.sql ?? "");
      expect(up).not.toMatch(/\bestado\s*=/);
      expect(up).not.toMatch(/\bdesfecho\s*=/);
      expect(up).not.toMatch(/\bfechada_em\s*=/);
      expect(up).not.toMatch(/\bproximo_passo_em\s*=/);
    });

    it("only writes where there is no step yet and the demand remains open (idempotent)", () => {
      const up = excerptUpdate(migration?.sql ?? "");
      expect(up).toMatch(/proximo_passo\s+is null/);
      expect(up).toMatch(/fechada_em\s+is null/);
    });
  });

  describe("idempotent appendage in the baseline (what the self-host applies)", () => {
    it("appendix mirrors function body BEFORE SCAN anon", () => {


      const scan = BASELINE.indexOf("---- VARREDURA anon:");


      const appendix = BASELINE.indexOf(
        "---- a demanda do caso encerrado ganha próximo passo (migration 0505",
      );
      expect(scan, "marca do bloco da VARREDURA anon não encontrada").toBeGreaterThan(0);
      expect(appendix, "função não está no apêndice do baseline").toBeGreaterThan(-1);


      expect(
        appendix,
        "função criada DEPOIS da VARREDURA anon — self-host esquecerá de revogar",
      ).toBeLessThan(scan);
      expect(existsSync(join(ROOT, "baseline.sql"))).toBe(true);
    });

    it("the body of the appendix does NOT differ from that of migration 0505", () => {
      const bodyMigration = bodyOf(migration?.sql ?? "", FN);
      const bodyAppendix = bodyOf(BASELINE, FN);
      expect(bodyMigration, "corpo na migration não lido").not.toBeNull();
      expect(bodyAppendix, "corpo no baseline não lido").not.toBeNull();

      expect(bodyAppendix).toBe(bodyMigration);
    });
  });
});
