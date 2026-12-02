import { readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MIGRATION = join(ROOT, "supabase", "migrations", "20260814210000_0159_o_teto_que_vincula.sql");
const BASELINE = join(ROOT, "supabase", "baseline.sql");
const BUDGET = "lib/agent-engine/edge/llm/orcamento.ts";

const FUNCTION = "fn_gasto_de_ia_do_mes";

const RAIZES_VARRIDAS = ["app", "components", "hooks", "lib", "workers"] as const;

const DEBT_FROZEN: Record<string, string> = {};

function filesVarridos(dir: string): string[] {
  const alvos: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = posix.join(dir, entry.name);
    if (entry.isDirectory()) alvos.push(...filesVarridos(rel));
    else if (rel.endsWith(".ts") || rel.endsWith(".tsx")) alvos.push(rel);
  }
  return alvos;
}


function calculatesGastoMensalInline(source: string): boolean {
  return /sum\(\s*(?:[a-z_]+\.)?cost_cents\s*\)/i.test(source) && /date_trunc\(\s*'month'/i.test(source);
}

function definitionOfFunction(sql: string): string | null {
  const start = sql.search(new RegExp(`^create\\s+or\\s+replace\\s+function\\s+public\\.${FUNCTION}\\b`, "im"));
  if (start === -1) return null;
  const end = sql.indexOf("$$;", start);
  if (end === -1) return null;
  return sql.slice(start, end + 3);
}

function incidents(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function normalize(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

const migration = readFileSync(MIGRATION, "utf8");
const baseline = readFileSync(BASELINE, "utf8");
const alvos = RAIZES_VARRIDAS.flatMap((r) => filesVarridos(r));

describe("an AI-only spending ruler", () => {
  describe("the ruler exists, there is only one, and it is the same in both schema artifacts", () => {
    it("the sweep reaches the five roots (emptiness guard)", () => {
      for (const root of RAIZES_VARRIDAS) {
        expect(filesVarridos(root).length, `${root}/ não devolveu arquivo nenhum`).toBeGreaterThan(0);
      }
      expect(alvos.length).toBeGreaterThan(500);
    });

    it("the function is created exactly once in the migration and once in the baseline", () => {
      const creation = new RegExp(`^create\\s+or\\s+replace\\s+function\\s+public\\.${FUNCTION}\\b`, "gim");
      expect([...migration.matchAll(creation)]).toHaveLength(1);
      expect([...baseline.matchAll(creation)]).toHaveLength(1);
    });

    it("the definition is IDENTICAL in migration and baseline", () => {
      const inMigration = definitionOfFunction(migration);
      const inBaseline = definitionOfFunction(baseline);
      expect(inMigration, "função não encontrada na migration 0159").not.toBeNull();
      expect(inBaseline, "função não encontrada no baseline.sql").not.toBeNull();
      expect(
        normalize(inBaseline ?? ""),
        "Quem aplica migrations e quem aplica o baseline ficariam com contas de gasto\n" +
          "diferentes — e o self-hoster recebe o baseline.",
      ).toEqual(normalize(inMigration ?? ""));
    });

    it("the definition is the sum of the month in llm_calls (positive control)", () => {


      const body = definitionOfFunction(migration) ?? "";
      expect(body).toMatch(/sum\(\s*cost_cents\s*\)/i);
      expect(body).toMatch(/from\s+public\.llm_calls/i);
      expect(body).toMatch(/created_at\s*>=\s*date_trunc\(\s*'month',\s*now\(\)\s*\)/i);
    });

    it("the role is revoked from public, anon and authenticated in both artifacts", () => {
      for (const [name, text] of [
        ["migration 0159", migration],
        ["baseline.sql", baseline],
      ] as const) {
        expect(text, `revoke ausente em ${name}`).toMatch(
          new RegExp(`revoke\\s+execute\\s+on\\s+function\\s+public\\.${FUNCTION}\\(uuid\\)\\s*\\n?\\s*from\\s+public,\\s*anon,\\s*authenticated;`, "i"),
        );
      }
    });
  });

  describe("no second ruler in the product", () => {
    const withDebt = alvos.filter((f) => calculatesGastoMensalInline(readFileSync(join(ROOT, f), "utf8")));

    it("no file outside of frozen debt calculates monthly expense inline", () => {
      expect(
        withDebt.filter((f) => !(f in DEBT_FROZEN)),
        "Este arquivo soma cost_cents numa janela mensal por conta própria — é uma\n" +
          "segunda régua, e a segunda régua sempre diverge da primeira.\n" +
          "Use `select public.fn_gasto_de_ia_do_mes($1)`.\n" +
          "Se a duplicação for temporária e conhecida, declare-a em DIVIDA_CONGELADA\n" +
          "com a onda que a remove — nunca apague a asserção.",
      ).toEqual([]);
    });

    it("the frozen debt only shrinks: every entry listed still has the debt", () => {
      const resolved = Object.keys(DEBT_FROZEN).filter((f) => !withDebt.includes(f));
      expect(
        resolved,
        "Entrada de DIVIDA_CONGELADA cuja dívida já foi paga. Apague a linha — uma\n" +
          "allowlist que não encolhe vira esconderijo para a próxima duplicação.",
      ).toEqual([]);
    });

    it("the gate asks the function for the expense, not a copy", () => {
      const source = readFileSync(join(ROOT, BUDGET), "utf8");
      expect(source.length).toBeGreaterThan(500);
      expect(
        incidents(source, FUNCTION),
        `${BUDGET} deixou de chamar ${FUNCTION} — o statement do gate voltou a ter conta própria`,
      ).toBeGreaterThan(0);
      expect(calculatesGastoMensalInline(source)).toBe(false);
    });
  });

  describe("negative control — the detector sees the second ruler when it exists", () => {
    it("acusa a query inline de assertBudget reintroduzida no statement do gate", () => {
      const source = readFileSync(join(ROOT, BUDGET), "utf8");
      const sabotado =
        source +
        "\nconst COPIA = `select coalesce(sum(cost_cents), 0)::float8 as spent" +
        " from llm_calls where organization_id = $1 and created_at >= date_trunc('month', now())`;\n";
      expect(calculatesGastoMensalInline(source)).toBe(false);
      expect(calculatesGastoMensalInline(sabotado)).toBe(true);
    });

    it("does not accuse anyone who adds cost_cents in another window (control control)", () => {


      expect(calculatesGastoMensalInline("select sum(cost_cents) from llm_calls where job_id = $1")).toBe(false);
    });

    it("distinguishes missing function from empty definition", () => {
      expect(definitionOfFunction("select 1;")).toBeNull();
    });
  });
});
