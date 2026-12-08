import { describe, expect, it } from "vitest";

import { groupAllowsAi } from "./ia-no-grupo";

describe("grupoLiberaIa", () => {
  it("releases only explicitly enabled keys", () => {
    expect(groupAllowsAi(true)).toBe(true);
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
      expect(groupAllowsAi(value), label).toBe(false);
    }
  });
});
