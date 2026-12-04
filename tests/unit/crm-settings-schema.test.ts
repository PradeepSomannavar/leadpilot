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
  ])("%s → desligado", (name, settings) => {
    expect(clientePelaAgendaLigado(settings)).toBe(false);
  });

  it("only the boolean true turns on, and the rest of the settings do not interfere", () => {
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
