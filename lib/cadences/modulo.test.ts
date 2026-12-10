import { describe, expect, it } from "vitest";

import { cadencesEnabled } from "./module";

describe("habilitação explícita das cadências", () => {
  it.each([null, {}, { cadencias: true }, { cadencias: { enabled: "true" } }, { cadencias: { enabled: false } }])(
    "falha fechada para configuração ausente ou malformada: %j", (settings) => {
      expect(cadencesEnabled(settings)).toBe(false);
    },
  );
  it("só o booleano verdadeiro da empresa habilita", () => {
    expect(cadencesEnabled({ cadencias: { enabled: true } })).toBe(true);
  });
});
