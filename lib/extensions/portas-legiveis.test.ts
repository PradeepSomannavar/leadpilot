import { describe, expect, it } from "vitest";

import { EXTENSION_PERMISSIONS } from "./capacidades";
import { nomeDaPorta, portasLegiveis } from "./portas-legiveis";

describe("screen-displayed capabilities", () => {
  it("every permission has a readable name, never a raw code", () => {
    for (const permission of EXTENSION_PERMISSIONS) {
      const name = nomeDaPorta(permission);
      expect(name, `${permission} sem nome`).toBeTruthy();
      expect(name, `${permission} vazou o valor técnico para a tela`).not.toContain("navigation.");
    }
  });

  it("cites ALL capabilities, not just the first", () => {
    const phrase = portasLegiveis(["navigation.inbox", "navigation.contacts"]);
    expect(phrase).toContain("Conversations");
    expect(phrase).toContain("Contacts");
  });

  it("extensions without Tasks are not described as opening nothing", () => {


    const phraseLocal = portasLegiveis(["navigation.inbox", "navigation.agenda"]);
    expect(phraseLocal).not.toContain("Não recebe acesso");
    expect(phraseLocal).toContain("Conversations");
    expect(phraseLocal).toContain("Calendar");
  });

  it("states limits alongside scope; opening and reading differ", () => {
    expect(portasLegiveis(["navigation.tasks"])).toContain("Opens Tasks; doesn't read your data.");
  });

  it("stable ordering: identical sets always produce identical text", () => {
    expect(portasLegiveis(["navigation.inbox", "navigation.agenda"])).toBe(
      portasLegiveis(["navigation.agenda", "navigation.inbox"]),
    );
  });

  it("explicitly describes empty lists without inventing scope", () => {
    expect(portasLegiveis([])).toContain("Doesn't open any screen and doesn't read your data.");
  });
});
