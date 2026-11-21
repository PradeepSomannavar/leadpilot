import { describe, expect, it } from "vitest";

import { clientePelaAgendaLigado } from "@/lib/schemas/settings";

describe("clientePelaAgendaLigado", () => {
  it.each([
    ["settings ausente", undefined],
    ["settings nulo", null],
    ["settings vazio", {}],
    ["crm nulo", { crm: null }],
    ["crm array", { crm: [] }],
    ["crm string", { crm: "ligado" }],
    ["chave ausente", { crm: {} }],
    ["false", { crm: { cliente_pela_agenda: false } }],
    ["string 'true'", { crm: { cliente_pela_agenda: "true" } }],
    ["número 1", { crm: { cliente_pela_agenda: 1 } }],
    ["settings array", [{ crm: { cliente_pela_agenda: true } }]],
  ])("%s → desligado", (_nome, settings) => {
    expect(clientePelaAgendaLigado(settings)).toBe(false);
  });

  it("só o booleano true liga, e o resto de settings não interfere", () => {
    expect(clientePelaAgendaLigado({ crm: { cliente_pela_agenda: true } })).toBe(true);
    expect(
      clientePelaAgendaLigado({
        visibility_mode: "all",
        agenda: { confirmation_delay_minutes: 10 },
        crm: { cliente_pela_agenda: true, outra: "coisa" },
      }),
    ).toBe(true);
  });
});
