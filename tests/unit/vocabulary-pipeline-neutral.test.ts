import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveVocabulary } from "@/lib/kanban/vocabulary";

const ROOT = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

const NEUTRAL = {
  lead: "Contact",
  lead_plural: "Contacts",
  deal: "Deal",
  deal_plural: "Deals",
  won: "Won",
  lost: "Lost",
  stage: "Stage",
  stage_plural: "Stages",
};


function pairs(args: string): Record<string, string> {
  const literals = [...args.matchAll(/'([^']*)'/g)].map((m) => m[1] ?? "");
  const obj: Record<string, string> = {};
  for (let i = 0; i + 1 < literals.length; i += 2) obj[literals[i]!] = literals[i + 1]!;
  return obj;
}


function definitions(sql: string): Array<{ indice: number; valor: Record<string, string> }> {
  const patterns = [
    /"vocabulary" "jsonb" DEFAULT "jsonb_build_object"\(([^)]*)\)/g,
    /alter table (?:public\.)?"?crm_pipelines"?\s+alter column "?vocabulary"? set default "?jsonb_build_object"?\(([^)]*)\)/gi,
  ];
  return patterns
    .flatMap((re) => [...sql.matchAll(re)].map((m) => ({ indice: m.index ?? 0, valor: pairs(m[1] ?? "") })))
    .sort((a, b) => a.indice - b.indice);
}

describe("funnel's default vocabulary is neutral (9080)", () => {
  const baseline = read("supabase/baseline.sql");
  const all = definitions(baseline);

  it("the probe finds the definition of the CREATE TABLE — otherwise the rest would be empty", () => {

    expect(all.length).toBeGreaterThanOrEqual(1);
    expect(all[0]!.valor.deal).toBe("Pedido");
  });

  it("the LAST definition in the baseline is neutral, with the SAME keys as the store default", () => {
    const last = all.at(-1)!.valor;
    expect(last).toEqual(NEUTRAL);
    expect(Object.keys(last).sort()).toEqual(Object.keys(all[0]!.valor).sort());
  });

  it("migration 9080 writes the same default, describes itself and does not rewrite any line", () => {
    const name = readdirSync(join(ROOT, "supabase/migrations")).find((f) => /^\d{14}_9080_/.test(f));
    expect(name, "migration 9080 ausente").toBeTruthy();
    const migration = read(`supabase/migrations/${name}`);
    expect(migration).toMatch(/^-- manifest:\s*\S/m);
    expect(definitions(migration).map((d) => d.valor)).toEqual([NEUTRAL]);
    expect(migration).not.toMatch(/^\s*update\b/im);
  });

  it("the screen fallback says the same as the bank", () => {
    const { lead, deal, won, lost } = NEUTRAL;
    expect(resolveVocabulary(null)).toEqual({ lead, deal, won, lost });
  });
});
