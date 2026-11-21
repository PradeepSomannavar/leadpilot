import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TAG_DE_CLIENTE } from "@/lib/contacts/cliente";

const MIGRATION = join(process.cwd(), "supabase/migrations/20260915180000_0262_cliente_pela_agenda.sql");
const BASELINE = join(process.cwd(), "supabase/baseline.sql");

const CONSTANTE = /c_etiqueta constant text := '([^']+)'/g;

describe("a etiqueta de cliente", () => {
  it("é a mesma no TypeScript e em TODA constante SQL, e elas são duas", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    const capturas = [...sql.matchAll(CONSTANTE)].map((m) => m[1]);
    expect(capturas, "a migration 0262 declara a etiqueta só em constantes, todas iguais").toEqual([
      TAG_DE_CLIENTE,
      TAG_DE_CLIENTE,
    ]);
  });

  it("nenhuma escrita ou comparação de array usa literal solto no lugar da constante", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    // Só o CÓDIGO: comentário que cite `array_append(tags, 'x')` não escreve nada.
    const codigo = sql
      .split("\n")
      .map((linha) => linha.replace(/--.*$/, ""))
      .join("\n");
    const soltos = codigo.match(/array_(append|remove)\([^)]*'|'[^']*'\s*=\s*any\(/g) ?? [];
    expect(soltos).toEqual([]);
  });

  it("o baseline carrega a mesma constante, os triggers de UPDATE e DELETE e o dono da etiqueta — é ele que o self-hoster aplica", () => {
    // Migração que só entra em `migrations/` não chega a quem instalou pelo kit.
    const baseline = readFileSync(BASELINE, "utf8");
    expect(baseline).toContain("trg_agendamento_recalcula_cliente");
    expect(baseline).toContain("trg_agendamento_apagado_recalcula_cliente");
    expect(baseline).toContain("add column if not exists client_tag_by_system");
    expect(baseline).toContain("add column if not exists client_recognized_at");
    expect(baseline).toContain("create or replace function public.fn_colunas_de_cliente_sao_do_sistema()");
    expect(baseline).toContain("create trigger trg_contato_colunas_de_cliente");
    expect(baseline).toContain("colunas_de_cliente_sao_do_sistema' using errcode = '42501'");
    expect(baseline).toContain("set_config('deskcomm.cliente_pela_agenda', 'on', true)");
    const constantesDoBaseline = [...baseline.matchAll(CONSTANTE)].map((m) => m[1]);
    expect(constantesDoBaseline).toEqual([TAG_DE_CLIENTE, TAG_DE_CLIENTE]);
  });
});
