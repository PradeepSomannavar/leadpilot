import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20260926150000_0426_motivo_de_perda_com_categoria.sql"),
  "utf8",
);
const MANIFEST = readFileSync(join(process.cwd(), "supabase", "migrations", "MANIFEST.md"), "utf8");
const TIPOS = readFileSync(join(process.cwd(), "lib", "database.types.ts"), "utf8");

/** O corpo do gatilho, sem comentários e sem espaços — o que o banco executa. */
function corpoDoGatilho(sql: string): string {
  expect(sql).toContain("fn_crm_lead_close_on_stage");
  const a = sql.lastIndexOf("  if v_is_won then");
  const b = sql.indexOf("  return new;", a);
  expect(a, "corpo do gatilho não encontrado").toBeGreaterThan(-1);
  expect(b, "fim do corpo do gatilho não encontrado").toBeGreaterThan(a);
  return sql
    .slice(a, b + "  return new;".length)
    .split("\n")
    .map((linha) => linha.replace(/--.*$/, "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ");
}

describe("lost_from_stage_id gravado pelo gatilho (#1537)", () => {
  it("baseline e migration executam o MESMO corpo — instalação nova não diverge", () => {
    expect(corpoDoGatilho(MIGRATION)).toBe(corpoDoGatilho(BASELINE));
  });

  it("a origem só nasce na transição para `lost`, preservando o que já havia", () => {
    for (const sql of [BASELINE, MIGRATION]) {
      expect(sql).toContain(
        "new.lost_from_stage_id := coalesce(new.lost_from_stage_id, old.stage_id);",
      );
      expect(sql).toContain("if tg_op = 'UPDATE' and old.status is distinct from 'lost' then");
    }
  });

  it("reabrir zera a origem — negócio aberto não tem etapa de perda", () => {
    const corpo = corpoDoGatilho(MIGRATION);
    expect(corpo).toContain(
      "new.status := 'open'; new.closed_at := null; new.lost_from_stage_id := null;",
    );
    expect(corpoDoGatilho(BASELINE)).toContain(
      "new.status := 'open'; new.closed_at := null; new.lost_from_stage_id := null;",
    );
  });

  it("a coluna existe nos TRÊS lugares da tripla", () => {
    expect(MIGRATION).toContain("add column if not exists lost_from_stage_id uuid");
    expect(BASELINE).toContain("add column if not exists lost_from_stage_id uuid");
    expect(MANIFEST).toContain("0426_motivo_de_perda_com_categoria");
    // Row, Insert e Update; e a FK em Relationships, que é o que o PostgREST vê
    // — a segunda FK para `crm_stages` torna ambíguo o embed sem dica.
    expect(TIPOS.match(/lost_from_stage_id\??:/g) ?? []).toHaveLength(3);
    expect(TIPOS).toContain('foreignKeyName: "fk_crm_leads_lost_from_stage"');
  });

  it("o trigger de validação lê o RÓTULO dos dois formatos de lost_reasons", () => {
    for (const sql of [BASELINE, MIGRATION]) {
      expect(sql).toContain("jsonb_typeof(e) = 'object'");
      expect(sql).toContain("nullif(e ->> 'label', '')");
      expect(sql).toContain("nullif(e #>> '{}', '')");
    }
  });
});
