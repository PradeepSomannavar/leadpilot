import { describe, expect, it } from "vitest";

import { precoNumero } from "./preco";

const COL = "mpreco.meta_value";
const LIMPO = `REGEXP_REPLACE(${COL}, '[^0-9.,]', '')`;

describe("precoNumero", () => {
  const sql = precoNumero(COL);

  it("tira tudo que não é dígito, ponto ou vírgula antes de converter ('R$ 650.000,00')", () => {
    expect(sql).toContain(LIMPO);
    // Depois de tirar a expressão limpa, a coluna crua não pode sobrar em CAST/REPLACE/LIKE/REGEXP.
    const semLimpo = sql.split(LIMPO).join("«limpo»");
    expect(semLimpo).not.toContain(COL);
    // Os três ramos do CAST convertem a coluna LIMPA.
    const casts = semLimpo.match(/CAST\([^\n]*AS DECIMAL\(10,2\)\)/g) ?? [];
    expect(casts).toHaveLength(3);
    for (const c of casts) expect(c).toContain("«limpo»");
  });

  it("preço sem nenhum dígito vira NULL (nunca 0), e é o PRIMEIRO ramo do CASE", () => {
    const primeiroWhen = sql.indexOf("WHEN");
    expect(sql.indexOf(`WHEN ${LIMPO} NOT REGEXP '[0-9]' THEN NULL`)).toBe(primeiroWhen);
  });

  it("não introduz placeholder nem nada que o validador de receita proíbe", () => {
    expect(sql).not.toContain("?");
    expect(sql).not.toMatch(/--|\/\*|#|;/);
  });

  it("o ramo de vírgula decimal vem ANTES do de ponto decimal", () => {
    const iVirgula = sql.indexOf("REGEXP ',[0-9]{1,2}$'");
    const iPonto = sql.indexOf("REGEXP '[.][0-9]{1,2}$'");
    expect(iVirgula).toBeGreaterThan(-1);
    expect(iPonto).toBeGreaterThan(-1);
    expect(iVirgula).toBeLessThan(iPonto);
  });

  it("cada ramo do CASE tem a forma da sua régua (vírgula decimal, ponto decimal, só milhar)", () => {
    // (b) vírgula decimal (BR): o ponto é milhar e sai, a vírgula vira ponto.
    expect(sql).toContain(
      `WHEN ${LIMPO} REGEXP ',[0-9]{1,2}$' THEN CAST(REPLACE(REPLACE(${LIMPO}, '.', ''), ',', '.') AS DECIMAL(10,2))`,
    );
    // (c) ponto decimal (US): a vírgula é milhar e sai, o ponto fica.
    expect(sql).toContain(
      `WHEN ${LIMPO} REGEXP '[.][0-9]{1,2}$' THEN CAST(REPLACE(${LIMPO}, ',', '') AS DECIMAL(10,2))`,
    );
    // (d) só separadores de milhar: os dois saem.
    expect(sql).toContain(
      `ELSE CAST(REPLACE(REPLACE(${LIMPO}, '.', ''), ',', '') AS DECIMAL(10,2))`,
    );
  });
});
