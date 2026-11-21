import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const INGEST = readFileSync("lib/waha/ingest.ts", "utf8");

describe("o horário do webhook, nos pontos de chamada", () => {
  it("nenhum ponto do ingest multiplica o timestamp cru por 1000", () => {
    const sobraram = INGEST.split("\n")
      .map((linha, i) => [i + 1, linha] as const)
      .filter(([, linha]) => /new Date\(\s*p\.timestamp\s*\*\s*1000\s*\)/.test(linha))
      .map(([n]) => `linha ${n}`);
    expect(sobraram, "ponto do ingest ainda calcula o horário na mão").toEqual([]);
  });

  it("os quatro lugares que gravam o horário usam `dataDoTimestamp`", () => {
    const chamadas = INGEST.match(/dataDoTimestamp\(p\.timestamp, now\)/g) ?? [];
    expect(chamadas.length, "faltou um ponto de chamada de dataDoTimestamp").toBe(4);
  });

  it("o instrumento enxerga o arquivo que diz enxergar (guarda de vacuidade)", () => {
    // Sem isto, um caminho errado ou um arquivo vazio faria os dois casos acima
    // passarem por ausência de dado.
    expect(INGEST).toContain("export function dataDoTimestamp");
    expect(INGEST.length).toBeGreaterThan(10_000);
  });
});
