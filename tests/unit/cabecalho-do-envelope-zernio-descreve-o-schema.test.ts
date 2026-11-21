import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FONTE = readFileSync("lib/channels/zernio/envelope.ts", "utf8");

/** Campos que o schema deixa `z.unknown()` — os que o leitor aceita em qualquer forma. */
function camposSemTipo(): string[] {
  const nomes: string[] = [];
  for (const linha of FONTE.split("\n")) {
    const m = /^\s*([A-Za-z_]\w*):\s*z\.unknown\(\)/.exec(linha);
    if (m) nomes.push(m[1]!);
  }
  return nomes.sort();
}

function declaradosSemTipo(): string[] | null {
  const m = /Sem tipo \(o leitor aceita qualquer forma\):\s*([^\n]*)/.exec(FONTE);
  if (!m) return null;
  return [...m[1]!.matchAll(/`([^`]+)`/g)].map((x) => x[1]!).sort();
}

describe("a regra do cabeçalho descreve o schema do envelope zernio (item 4 do #290)", () => {
  it("o cabeçalho DECLARA, na linha marcada, o mesmo conjunto que o schema deixa sem tipo", () => {
    // Antes do conserto o cabeçalho não tinha linha assim nenhuma: ele afirmava
    // uma regra que o schema não seguia. `null` aqui é o defeito, não borda.
    expect(declaradosSemTipo()).toEqual(camposSemTipo());
  });

  it("o cabeçalho não repete a regra antiga", () => {
    expect(FONTE).not.toContain("sem guarda própria");
  });
});
