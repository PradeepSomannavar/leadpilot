import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MIGRATION =
  "supabase/migrations/20261018120002_0677_renomear_que_junta_guarda_a_cor_e_avisa.sql";


function lastDefinition(text: string, fn: string): string {
  const brand = `create or replace function public.${fn}(`;
  let find = -1;
  for (let i = text.indexOf(brand); i !== -1; i = text.indexOf(brand, i + 1)) find = i;
  if (find === -1) return "";
  const opening = /\$([a-z_]*)\$/i.exec(text.slice(find, find + 600));
  if (!opening) return "";
  const delimitador = opening[0];
  const endReal = text.indexOf(delimitador, find + opening.index + delimitador.length);
  if (endReal === -1) return "";
  return text
    .slice(find, endReal + delimitador.length)
    .split("\n")
    .map((l) => l.replace(/--.*$/, ""))
    .join("\n");
}


const DESEMPATE =
  /order by lower\(x\.chave\),\s*\(\(x\.valor ->> 'cor'\) is not null or \(x\.valor ->> 'descricao'\) is not null\) desc,\s*x\.ord/;

describe("rename that joins: the tiebreaker and the warning are in BOTH artifacts", () => {
  const migration = readFileSync(join(ROOT, MIGRATION), "utf8");
  const baseline = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8");

  it("the migration exists and is described in the file itself (not in the MANIFEST)", () => {
    expect(migration).toMatch(/^-- manifest: .+/m);
  });

  it("migration redefines the function in the signature of FIVE arguments and reasserts privileges", () => {
    expect(migration).toMatch(
      /create or replace function public\.fn_vocabulario_de_tags_operar\(\s*p_org uuid,/,
    );


    expect(migration).toMatch(
      /revoke execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text, text\) from public, anon;/,
    );
    expect(migration).toMatch(
      /grant\s+execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text, text\) to authenticated, service_role;/,
    );

    expect(migration).not.toMatch(
      /grant\s+execute\s+on\s+function[\s\S]{0,120}?\bto\b[^;]*\banon\b/,
    );
  });

  it("⭐ the LAST definition of the migration breaks the tie by metadata, before the order", () => {
    const body = lastDefinition(migration, "fn_vocabulario_de_tags_operar");

    expect(body.length).toBeGreaterThan(1000);
    expect(body).toMatch(DESEMPATE);


    expect(body).not.toMatch(/order by lower\(x\.chave\), x\.ord/);

    expect(body).toMatch(/'juntou', v_juntou/);
  });

  it("⭐ the baseline appendix carries the SAME fix — it's what self-host applies", () => {
    const body = lastDefinition(baseline, "fn_vocabulario_de_tags_operar");
    expect(body.length).toBeGreaterThan(1000);
    expect(body).toMatch(DESEMPATE);
    expect(body).not.toMatch(/order by lower\(x\.chave\), x\.ord/);
    expect(body).toMatch(/'juntou', v_juntou/);
  });

  it("⭐ the last definition maintains the cancellation BY KEY of 0673 — deleting one does not delete the others", () => {
    for (const text of [migration, baseline]) {
      const body = lastDefinition(text, "fn_vocabulario_de_tags_operar");
      expect(body.length).toBeGreaterThan(1000);
      expect(body).not.toMatch(/when v_remover then null/);
      expect(body.match(/when v_remover and lower\(btrim\(/g)?.length).toBe(3);
    }

    expect(baseline.indexOf("-- ---- renomear que junta:")).toBeGreaterThan(
      baseline.indexOf("(migration 0673, issue #2895) ----"),
    );
    expect(baseline.indexOf("(migration 0673, issue #2895) ----")).toBeGreaterThan(-1);
  });

  it("the appendix enters BEFORE the SCAN anon — after it the cure does not reach it", () => {
    const appendix = migration.indexOf("-- ---- renomear que junta:");
    const scan = baseline.search(/^-- ---- VARREDURA anon:/m);
    expect(appendix).toBeGreaterThan(-1);
    expect(scan).toBeGreaterThan(-1);
    expect(baseline.indexOf("-- ---- renomear que junta:")).toBeLessThan(scan);
  });
});
