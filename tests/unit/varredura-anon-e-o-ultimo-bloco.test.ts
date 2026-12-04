import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");


const MARCADOR = /^-- ---- VARREDURA anon:/m;

const CREATES_FUNCTION = /^[ \t]*create[ \t]+(?:or[ \t]+replace[ \t]+)?function/gim;


const GRANT_TO_ANON = /^[ \t]*grant[ \t][^;]*\bto\b[^;]*\banon\b/gim;

function positionOfScan(sql: string): number {
  return MARCADOR.exec(sql)?.index ?? -1;
}

function positionsOf(sql: string, pattern: RegExp): number[] {
  return [...sql.matchAll(pattern)].map((m) => m.index);
}


function rowOf(sql: string, offset: number): number {
  return sql.slice(0, offset).split("\n").length;
}

describe("baseline.sql — anon scan is the last block", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("the instrument finds what it needs to find (vacuity guard)", () => {


    expect(
      positionOfScan(sql),
      "bloco da varredura (migration 0116) não encontrado no baseline.sql — " +
        "ele foi removido, ou o cabeçalho '-- ---- VARREDURA anon:' foi reescrito?",
    ).toBeGreaterThan(-1);
    expect(positionsOf(sql, CREATES_FUNCTION).length).toBeGreaterThan(40);
  });

  it("no functions are created after scanning", () => {
    const scan = positionOfScan(sql);
    const after = positionsOf(sql, CREATES_FUNCTION)
      .filter((i) => i > scan)
      .map((i) => `linha ${rowOf(sql, i)}`);

    expect(
      after,
      "Função criada DEPOIS do bloco da varredura de anon (que está na linha " +
        `${rowOf(sql, scan)}).\n` +
        "O ALTER DEFAULT PRIVILEGES do corpo do baseline faz toda função nova nascer com\n" +
        "EXECUTE para anon; a varredura cura isso, mas só para o que veio ANTES dela.\n" +
        "Mova o apêndice novo para cima do bloco — ele é, de propósito, o último do arquivo.",
    ).toEqual([]);
  });

  it("no grant returns anon after scan", () => {


    const scan = positionOfScan(sql);
    const after = positionsOf(sql, GRANT_TO_ANON)
      .filter((i) => i > scan)
      .map((i) => `linha ${rowOf(sql, i)}`);

    expect(after, "grant para anon depois da varredura — a cura é desfeita no mesmo run").toEqual(
      [],
    );
  });

  it("the instrument sees the violation when it exists (negative control)", () => {


    const sabotado = `${sql}\n-- ---- alguma coisa (migration 9999) ----\ncreate or replace function public.fn_sabotagem() returns int\n  language sql as $$ select 1 $$;\n\ngrant execute on function public.fn_sabotagem() to anon;\n`;

    const after = (text: string, pattern: RegExp) =>
      positionsOf(text, pattern).filter((i) => i > positionOfScan(text)).length;

    expect(after(sabotado, CREATES_FUNCTION) - after(sql, CREATES_FUNCTION)).toBe(1);
    expect(after(sabotado, GRANT_TO_ANON) - after(sql, GRANT_TO_ANON)).toBe(1);
  });

  it("the prose of the block itself is not confused with code", () => {
    const prose =
      "-- Lista conserta o estoque e reabre no próximo `create function`.\n" +
      "-- grant execute on function public.fn_x() to anon;\n";
    expect(positionsOf(prose, CREATES_FUNCTION)).toEqual([]);
    expect(positionsOf(prose, GRANT_TO_ANON)).toEqual([]);
  });
});
