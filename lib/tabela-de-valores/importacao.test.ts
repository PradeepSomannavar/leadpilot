import { describe, expect, it } from "vitest";

import type { SheetMatrix } from "@/lib/planilha/ler-arquivo";
import { chaveDoArquivo, montarPrevia } from "@/lib/tabela-de-valores/importacao";
import { lerPlanilhaDaTabelaDeValores } from "@/lib/tabela-de-valores/planilha";
import type { LeituraDaTabelaDeValores } from "@/lib/tabela-de-valores/tipos";

function read(headers: string[], rows: string[][]): LeituraDaTabelaDeValores {
  const sheet: SheetMatrix = { headers, rows };
  const r = lerPlanilhaDaTabelaDeValores(sheet);
  if ("erro" in r) throw new Error(r.erro);
  return r;
}

const SPREADSHEET = read(
  ["codigo", "descricao", "valor de partida", "valor limite"],
  [
    ["1010", "Consultation", "120,00", "180,00"],
    ["2020", "Radiografia", "45,50", "70,00"],
    ["3030", "Urgência", "300,00", "250,00"],
  ],
);

describe("Build preview — pure preview with one classification", () => {
  it("Separates accepted/rejected rows with per-reason summary", () => {
    const preview = montarPrevia(SPREADSHEET, { chave_do_arquivo: "abc" });

    expect(preview.entram.map((l) => l.item.codigo)).toEqual(["1010", "2020"]);
    expect(preview.fora.map((l) => l.codigo)).toEqual(["limite_menor_que_partida"]);
    expect(preview.total_linhas).toBe(3);
    expect(preview.chave_do_arquivo).toBe("abc");
    expect(Object.keys(preview.resumo)).toHaveLength(8);
    expect(preview.resumo.sem_codigo).toBe(0);
    expect(preview.resumo.limite_menor_que_partida).toBe(1);
  });

  it("Existing table codes reject instead of overwriting", () => {
    const previewLocal = montarPrevia(SPREADSHEET, {
      chave_do_arquivo: "abc",
      codigos_na_tabela: new Set(["1010"]),
    });
    expect(previewLocal.entram.map((l) => l.item.codigo)).toEqual(["2020"]);
    expect(previewLocal.fora.map((l) => [l.codigo, l.codigo_do_procedimento])).toEqual([
      ["ja_existe_na_tabela", "1010"],
      ["limite_menor_que_partida", "3030"],
    ]);
    expect(previewLocal.fora.map((l) => l.linha)).toEqual([2, 4]);
  });

  it("Row-specific reasons precede already-exists because the defect belongs to the file", () => {
    const previewLocal2 = montarPrevia(SPREADSHEET, {
      chave_do_arquivo: "abc",
      codigos_na_tabela: new Set(["3030"]),
    });
    const ofReversed = previewLocal2.fora.find((l) => l.codigo_do_procedimento === "3030");
    expect(ofReversed?.codigo).toBe("limite_menor_que_partida");
  });

  it("File key is SHA-256 of its bytes", () => {
    const bytes = new TextEncoder().encode("codigo;descricao\n1010;Consulta\n");
    expect(chaveDoArquivo(bytes)).toBe(
      "fa5e1084d4945c7a8a47065e61abf54c86e560ea4532337fbb169e8b48de5be4",
    );
    expect(chaveDoArquivo(new TextEncoder().encode("outro"))).not.toBe(chaveDoArquivo(bytes));
  });
});
