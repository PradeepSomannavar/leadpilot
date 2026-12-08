import { describe, expect, it } from "vitest";

import { numericPrice } from "./preco";

const COL = "mpreco.meta_value";
const CLEAN = `REGEXP_REPLACE(${COL}, '[^0-9.,]', '')`;

describe("precoNumero", () => {
  const sql = numericPrice(COL);

  it("strips everything except digits, dots and commas before price conversion", () => {
    expect(sql).toContain(CLEAN);

    const withoutClean = sql.split(CLEAN).join("«limpo»");
    expect(withoutClean).not.toContain(COL);

    const casts = withoutClean.match(/CAST\([^\n]*AS DECIMAL\(10,2\)\)/g) ?? [];
    expect(casts).toHaveLength(3);
    for (const c of casts) expect(c).toContain("«limpo»");
  });

  it("digitless prices become NULL, never zero, in the FIRST CASE branch", () => {
    const firstWhen = sql.indexOf("WHEN");
    expect(sql.indexOf(`WHEN ${CLEAN} NOT REGEXP '[0-9]' THEN NULL`)).toBe(firstWhen);
  });

  it("introduces no placeholders or forbidden recipe syntax", () => {
    expect(sql).not.toContain("?");
    expect(sql).not.toMatch(/--|\/\*|#|;/);
  });

  it("decimal-comma branch precedes decimal-point branch", () => {
    const iComma = sql.indexOf("REGEXP ',[0-9]{1,2}$'");
    const iPoint = sql.indexOf("REGEXP '[.][0-9]{1,2}$'");
    expect(iComma).toBeGreaterThan(-1);
    expect(iPoint).toBeGreaterThan(-1);
    expect(iComma).toBeLessThan(iPoint);
  });

  it("CASE branches match comma, point and thousands formats", () => {

    expect(sql).toContain(
      `WHEN ${CLEAN} REGEXP ',[0-9]{1,2}$' THEN CAST(REPLACE(REPLACE(${CLEAN}, '.', ''), ',', '.') AS DECIMAL(10,2))`,
    );

    expect(sql).toContain(
      `WHEN ${CLEAN} REGEXP '[.][0-9]{1,2}$' THEN CAST(REPLACE(${CLEAN}, ',', '') AS DECIMAL(10,2))`,
    );

    expect(sql).toContain(
      `ELSE CAST(REPLACE(REPLACE(${CLEAN}, '.', ''), ',', '') AS DECIMAL(10,2))`,
    );
  });
});
