import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TAG_DE_CLIENTE } from "@/lib/contacts/cliente";

const MIGRATION = join(process.cwd(), "supabase/migrations/20260915180000_0262_cliente_pela_agenda.sql");
const BASELINE = join(process.cwd(), "supabase/baseline.sql");

const CONSTANTE = /c_etiqueta constant text := '([^']+)'/g;

describe("the customer label", () => {
  it("is the same in TypeScript and in EVERY SQL constant, and they are two", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    const capturas = [...sql.matchAll(CONSTANTE)].map((m) => m[1]);
    expect(capturas, "a migration 0262 declara a etiqueta só em constantes, todas iguais").toEqual([
      TAG_DE_CLIENTE,
      TAG_DE_CLIENTE,
    ]);
  });

  it("no array writing or comparison uses a loose literal in place of the constant", () => {
    const sql = readFileSync(MIGRATION, "utf8");

    const code = sql
      .split("\n")
      .map((row) => row.replace(/--.*$/, ""))
      .join("\n");
    const soltos = code.match(/array_(append|remove)\([^)]*'|'[^']*'\s*=\s*any\(/g) ?? [];
    expect(soltos).toEqual([]);
  });

  it("the baseline carries the same constant, the UPDATE and DELETE triggers and the label owner — this is what the self-hoster applies", () => {

    const baseline = readFileSync(BASELINE, "utf8");
    expect(baseline).toContain("trg_agendamento_recalcula_cliente");
    expect(baseline).toContain("trg_agendamento_apagado_recalcula_cliente");
    expect(baseline).toContain("add column if not exists client_tag_by_system");
    expect(baseline).toContain("add column if not exists client_recognized_at");
    expect(baseline).toContain("create or replace function public.fn_colunas_de_cliente_sao_do_sistema()");
    expect(baseline).toContain("create trigger trg_contato_colunas_de_cliente");
    expect(baseline).toContain("colunas_de_cliente_sao_do_sistema' using errcode = '42501'");
    expect(baseline).toContain("set_config('deskcomm.cliente_pela_agenda', 'on', true)");
    const constantesBaseline = [...baseline.matchAll(CONSTANTE)].map((m) => m[1]);
    expect(constantesBaseline).toEqual([TAG_DE_CLIENTE, TAG_DE_CLIENTE]);
  });
});
