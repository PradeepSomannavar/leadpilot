import { describe, expect, it } from "vitest";

import { grupoLiberaIa } from "./ia-no-grupo";

describe("grupoLiberaIa", () => {
  it("releases only explicitly enabled keys", () => {
    expect(grupoLiberaIa(true)).toBe(true);
  });

  it("fails closed: everything else means no reply", () => {
    const cases: [unknown, string][] = [
      [false, "desligada"],
      [null, "coluna nula (linha anterior à migration)"],
      [undefined, "coluna nem veio no SELECT"],
      [0, "zero"],
      ["true", "texto 'true'"],
      ["sim", "texto 'sim'"],
      [{}, "objeto"],
      [NaN, "NaN"],
    ];
    for (const [value, label] of cases) {
      expect(grupoLiberaIa(value), label).toBe(false);
    }
  });
});
