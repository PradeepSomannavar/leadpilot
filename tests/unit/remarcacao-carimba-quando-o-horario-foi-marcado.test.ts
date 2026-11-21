import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(process.cwd(), "supabase");
const BASELINE = readFileSync(join(RAIZ, "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(RAIZ, "migrations", "20261004110000_0536_remarcacao_carimba_o_horario.sql"),
  "utf8",
);

/** O cabeçalho do bloco da 0116 — de propósito, o último do apêndice que cria função. */
const VARREDURA = /^-- ---- VARREDURA anon:/m;

/** Comentário não prova nada: o que tem de estar é no COMANDO. */
function semComentarios(sql: string): string {
  return sql
    .split("\n")
    .filter((l) => !/^\s*--/.test(l))
    .join("\n");
}

const COLUNA = "add column if not exists starts_at_marked_at timestamptz";
const GUARD = "if new.starts_at is distinct from old.starts_at then";
const CARIMBO = "new.starts_at_marked_at := clock_timestamp();";
const GATILHO = "create trigger trg_starts_at_marked_at";
const BLOCO = "-- ---- a remarcação carimba quando o horário foi marcado (migration 0536) ----";

describe("a remarcação carimba quando o horário foi marcado (#2230)", () => {
  it("o instrumento acha o que precisa achar (guarda de vacuidade)", () => {
    // Sem isto, um cabeçalho `-- manifest:` ausente ou um marcador reescrito
    // fariam as asserções abaixo passarem por ausência de dado.
    expect(MIGRATION.split("\n")[0]).toMatch(/^-- manifest: \S/);
    expect(VARREDURA.test(BASELINE), "bloco da varredura anon não encontrado").toBe(true);
    expect(BASELINE.indexOf(BLOCO)).toBeGreaterThan(0);
    expect(BASELINE.indexOf(GATILHO)).toBeGreaterThan(0);
  });

  it.each([
    ["a migration", MIGRATION],
    ["o baseline", BASELINE],
  ])("%s declara a coluna e o gatilho", (_nome, artefato) => {
    const sql = semComentarios(artefato);
    expect(sql).toContain(COLUNA);
    expect(sql).toContain("create or replace function public.fn_starts_at_marked_at()");
    expect(sql).toContain(GATILHO);
    // `before update of starts_at` — o carimbo só anda quando a coluna do
    // horário entra no SET; nota, link do Meet e status não disparam.
    expect(sql).toMatch(/before update of starts_at on public\.calendar_appointments/);
  });

  it.each([
    ["a migration", MIGRATION],
    ["o baseline", BASELINE],
  ])("%s usa o guard `is distinct from` — nomear a coluna no SET não é mudá-la", (_nome, artefato) => {
    const sql = semComentarios(artefato);
    expect(sql).toContain(GUARD);
    expect(sql).toContain(CARIMBO);
    // O guard precede o carimbo, senão toda escrita reposicionaria a régua.
    expect(sql.indexOf(GUARD)).toBeLessThan(sql.indexOf(CARIMBO));
    // E o corpo devolve `new`, com o carimbo gravado — gatilho BEFORE de verdade.
    expect(sql).toContain("return new;");
  });

  it("o bloco do baseline fica ANTES da varredura anon — a função nova nasce curada", () => {
    const varredura = BASELINE.search(VARREDURA);
    expect(varredura).toBeGreaterThan(0);
    expect(BASELINE.indexOf(BLOCO)).toBeLessThan(varredura);
    // E o gatilho também: ele precisa existir depois de quem cria a função.
    expect(BASELINE.indexOf(GATILHO)).toBeLessThan(varredura);
  });

  it("a coluna não tem backfill — a linha nunca remarcada segue sob `created_at`", () => {
    expect(semComentarios(MIGRATION)).not.toMatch(/update\s+public\.calendar_appointments/i);
    expect(BASELINE).not.toMatch(/\bset\s+starts_at_marked_at/i);
  });

  it("o número e o carimbo da migration são únicos", () => {
    const arquivos = readdirSync(join(RAIZ, "migrations")).filter((f) => f.endsWith(".sql"));
    const mesmoCarimbo = arquivos.filter((f) => f.startsWith("20261004110000_"));
    const mesmoNumero = arquivos.filter((f) => /^\d{14}_0536_/.test(f));
    expect(mesmoCarimbo).toEqual(["20261004110000_0536_remarcacao_carimba_o_horario.sql"]);
    expect(mesmoNumero).toEqual(mesmoCarimbo);
  });
});
