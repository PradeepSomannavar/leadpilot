import { describe, expect, it } from "vitest";

import { grupoLiberaIa } from "./ia-no-grupo";

describe("grupoLiberaIa", () => {
  it("libera apenas quando a chave está explicitamente ligada", () => {
    expect(grupoLiberaIa(true)).toBe(true);
  });

  it("falha fechada: todo o resto é não responde", () => {
    const casos: [unknown, string][] = [
      [false, "desligada"],
      [null, "coluna nula (linha anterior à migration)"],
      [undefined, "coluna nem veio no SELECT"],
      [0, "zero"],
      ["true", "texto 'true'"],
      ["sim", "texto 'sim'"],
      [{}, "objeto"],
      [NaN, "NaN"],
    ];
    for (const [valor, rotulo] of casos) {
      expect(grupoLiberaIa(valor), rotulo).toBe(false);
    }
  });
});
