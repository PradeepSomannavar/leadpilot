import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const DIR_MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const NAME = "fn_lgpd_redigir_secoes_de_modulo";
const BRAND = `create or replace function public.${NAME}()`;


function lastDefinition(text: string): string {
  const start = text.lastIndexOf(BRAND);
  if (start < 0) return "";
  const end = text.indexOf("create or replace function", start + BRAND.length);
  return text.slice(start, end < 0 ? text.length : end);
}

const files = readdirSync(DIR_MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort();

function read(name: string): string {
  return readFileSync(join(DIR_MIGRATIONS, name), "utf8");
}


const thatRedefinem = files.filter((f) => read(f).includes(BRAND));

const lastInChain =
  thatRedefinem.length > 0 ? lastDefinition(read(thatRedefinem[thatRedefinem.length - 1]!)) : "";
const lastInBaseline = lastDefinition(BASELINE);


const PRESERVES_NULL = "case when %1$I is null then null else %2$L end', c, v_rotulo";

const INVENTS_DATA = "format('%I = %L', c, v_rotulo)";

describe("LGPD section label preserves null (issue #2656)", () => {
  it("the probe is alive — the function exists in both sources and the chain has a history", () => {
    expect(thatRedefinem.length, "nenhuma migration redefine a função — o parser mudou?").toBeGreaterThan(1);
    expect(lastInBaseline, "a última definição da função sumiu do baseline").not.toBe("");
    expect(lastInChain, "nenhuma migration redefine a função").not.toBe("");

    expect(thatRedefinem.some((f) => f.includes("_0485_"))).toBe(true);
    expect(thatRedefinem.some((f) => f.includes("_0619_"))).toBe(true);
  });

  it("ON CHAIN: the last definition assembles the set preserving the null, and does not write labels blindly", () => {
    expect(lastInChain, "a última definição da cadeia não preserva o nulo do colunas_rotulo").toContain(
      PRESERVES_NULL,
    );
    expect(lastInChain, "a última definição da cadeia ainda grava o rótulo sobre a coluna nula").not.toContain(
      INVENTS_DATA,
    );
  });

  it("NO BASELINE: the last definition assembles the set preserving the null, and does not write labels blindly", () => {
    expect(lastInBaseline, "a última definição do baseline não preserva o nulo do colunas_rotulo").toContain(
      PRESERVES_NULL,
    );
    expect(lastInBaseline, "a última definição do baseline ainda grava o rótulo sobre a coluna nula").not.toContain(
      INVENTS_DATA,
    );
  });

  it("the fix is FORWARD-FIX: it comes out in a subsequent migration to those already applied", () => {
    const last = thatRedefinem[thatRedefinem.length - 1]!;
    expect(last, "o conserto reescreveu uma migration já aplicada em vez de abrir uma nova").not.toMatch(
      /_(0485|0619)_/,
    );
    expect(lastInChain, "a migration do conserto não carrega a cláusula nova").toContain(PRESERVES_NULL);
  });

  it("0619 continues with the old body — history has not been rewritten", () => {
    const applied = thatRedefinem.find((f) => f.includes("_0619_"));
    expect(applied, "a migration 0619 sumiu da árvore").toBeTruthy();
    expect(read(applied!), "a 0619 foi editada — migration aplicada é intocável").toContain(INVENTS_DATA);
  });

  it("the label remains the only possible value for the FILLED column", () => {
    const NEW_ROTOR = "public.fn_lgpd_rotulo_anonimizado(new.id)";
    for (const origin of [lastInChain, lastInBaseline]) {
      expect(origin).toContain(NEW_ROTOR);
      expect(origin).toContain("'^Cliente Anonimizado #[0-9a-f]{8}$'");
      expect(
        origin,
        "a última definição voltou a derivar o rótulo do id — o defeito do #2342",
      ).not.toContain("substring(new.id::text from 1 for 8)");
    }

    const old = thatRedefinem.find((f) => f.includes("_0619_"));
    expect(read(old!), "a 0619 deixou de ter a fórmula de antes").toContain(
      "substring(new.id::text from 1 for 8)",
    );
  });
});
