import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

/** O cabeçalho do bloco da 0116, no apêndice. */
const MARCADOR = /^-- ---- VARREDURA anon:/m;

const CRIA_FUNCAO = /^[ \t]*create[ \t]+(?:or[ \t]+replace[ \t]+)?function/gim;

/** Devolve `anon` a algo — o outro jeito de desfazer a varredura por baixo. */
const GRANT_PARA_ANON = /^[ \t]*grant[ \t][^;]*\bto\b[^;]*\banon\b/gim;

function posicaoDaVarredura(sql: string): number {
  return MARCADOR.exec(sql)?.index ?? -1;
}

function posicoesDe(sql: string, padrao: RegExp): number[] {
  return [...sql.matchAll(padrao)].map((m) => m.index);
}

/** Nº da linha (1-based) de um offset, para a mensagem de falha ser acionável. */
function linhaDe(sql: string, offset: number): number {
  return sql.slice(0, offset).split("\n").length;
}

describe("baseline.sql — a varredura de anon é o último bloco", () => {
  const sql = readFileSync(BASELINE, "utf8");

  it("o instrumento acha o que precisa achar (guarda de vacuidade)", () => {
    // Sem isto, um marcador renomeado ou um regex quebrado fariam as asserções
    // abaixo passarem por ausência de dado — verde por não medir nada.
    expect(
      posicaoDaVarredura(sql),
      "bloco da varredura (migration 0116) não encontrado no baseline.sql — " +
        "ele foi removido, ou o cabeçalho '-- ---- VARREDURA anon:' foi reescrito?",
    ).toBeGreaterThan(-1);
    expect(posicoesDe(sql, CRIA_FUNCAO).length).toBeGreaterThan(40);
  });

  it("nenhuma função é criada depois da varredura", () => {
    const varredura = posicaoDaVarredura(sql);
    const depois = posicoesDe(sql, CRIA_FUNCAO)
      .filter((i) => i > varredura)
      .map((i) => `linha ${linhaDe(sql, i)}`);

    expect(
      depois,
      "Função criada DEPOIS do bloco da varredura de anon (que está na linha " +
        `${linhaDe(sql, varredura)}).\n` +
        "O ALTER DEFAULT PRIVILEGES do corpo do baseline faz toda função nova nascer com\n" +
        "EXECUTE para anon; a varredura cura isso, mas só para o que veio ANTES dela.\n" +
        "Mova o apêndice novo para cima do bloco — ele é, de propósito, o último do arquivo.",
    ).toEqual([]);
  });

  it("nenhum grant devolve anon depois da varredura", () => {
    // O outro caminho para o mesmo estrago: não criar função nova, e sim
    // reconceder o que a varredura acabou de tirar.
    const varredura = posicaoDaVarredura(sql);
    const depois = posicoesDe(sql, GRANT_PARA_ANON)
      .filter((i) => i > varredura)
      .map((i) => `linha ${linhaDe(sql, i)}`);

    expect(depois, "grant para anon depois da varredura — a cura é desfeita no mesmo run").toEqual(
      [],
    );
  });

  it("o instrumento enxerga a violação quando ela existe (controle negativo)", () => {
    // Sabotagem: o mesmo arquivo com um bloco colado DEPOIS da varredura, que é
    // exatamente o movimento natural de quem adiciona uma migration.
    const sabotado = `${sql}\n-- ---- alguma coisa (migration 9999) ----\ncreate or replace function public.fn_sabotagem() returns int\n  language sql as $$ select 1 $$;\n\ngrant execute on function public.fn_sabotagem() to anon;\n`;

    const depois = (texto: string, padrao: RegExp) =>
      posicoesDe(texto, padrao).filter((i) => i > posicaoDaVarredura(texto)).length;

    expect(depois(sabotado, CRIA_FUNCAO) - depois(sql, CRIA_FUNCAO)).toBe(1);
    expect(depois(sabotado, GRANT_PARA_ANON) - depois(sql, GRANT_PARA_ANON)).toBe(1);
  });

  it("a prosa do próprio bloco não é confundida com código", () => {
    const prosa =
      "-- Lista conserta o estoque e reabre no próximo `create function`.\n" +
      "-- grant execute on function public.fn_x() to anon;\n";
    expect(posicoesDe(prosa, CRIA_FUNCAO)).toEqual([]);
    expect(posicoesDe(prosa, GRANT_PARA_ANON)).toEqual([]);
  });
});
