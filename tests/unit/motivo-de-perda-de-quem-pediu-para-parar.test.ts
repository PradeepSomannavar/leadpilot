import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_LOST_REASONS,
  categoriaPadraoDoMotivo,
  rotuloDoMotivoDePerda,
} from "@/lib/schemas/leads";
import { translate } from "@/lib/i18n/dicionario";

const REASON = "opted_out_of_messages";
const root = path.resolve(__dirname, "../..");
const baseline = readFileSync(path.join(root, "supabase/baseline.sql"), "utf8");


function canonicosDoTrigger(sql: string): string[] {
  const cut = sql.lastIndexOf("create or replace function public.fn_validate_lost_reason_required()");
  expect(cut, "fn_validate_lost_reason_required não encontrada").toBeGreaterThan(-1);
  const declaration = /v_canonical text\[\] := array\[([\s\S]*?)\];/.exec(sql.slice(cut));
  const list = declaration?.[1];
  expect(list, "array v_canonical não encontrado").toBeDefined();
  return [...(list ?? "").matchAll(/'([a-z_]+)'/g)].flatMap((m) => m[1] ?? []);
}

describe("reason for loss of those who asked not to receive messages", () => {

  it("the baseline trigger accepts ALL canonical reasons from the code", () => {
    expect(canonicosDoTrigger(baseline).sort()).toEqual([...CANONICAL_LOST_REASONS].sort());
  });

  it("migration 0513 accepts the reason and is in the MANIFEST", () => {
    const dir = path.join(root, "supabase/migrations");
    const file = readdirSync(dir).find((f) => f.includes("_0513_"));
    expect(file, "migration 0513 ausente").toBeDefined();
    expect(canonicosDoTrigger(readFileSync(path.join(dir, file!), "utf8"))).toContain(REASON);
    expect(readFileSync(path.join(dir, "MANIFEST.md"), "utf8")).toContain("0513_motivo_de_perda_pediu_para_nao_receber");
  });

  it("counts as a loss: no baseline metric excludes it", () => {
    expect(baseline).not.toMatch(/lost_reason[^\n]*<>\s*'opted_out_of_messages'/);
  });
});
