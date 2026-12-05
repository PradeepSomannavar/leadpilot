import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";

import { MOTIVO_DA_PAUSA_EM_TEXTO, mensagemDaRecusaDoCanal } from "./motivo-da-pausa";

describe("Prospecting pause reason in screen wording", () => {
  it("Outside the test list, explains test mode, AI behavior and where to enable", () => {
    const text = mensagemDaRecusaDoCanal("fora_da_lista_de_teste");

    expect(text).toContain("in test mode");
    expect(text).toContain("only talks to numbers on the test list");
    expect(text).toContain("Connections");
    expect(text).toContain("Set up AI access");
    expect(text).toContain("Open support to the public");
    expect(text, "o código interno não é texto de tela").not.toContain(
      "fora_da_lista_de_teste",
    );
  });

  it("Unknown reasons retain the raw code without invented wording", () => {
    const textLocal = mensagemDaRecusaDoCanal("motivo_que_ninguem_traduziu");

    expect(textLocal).toBe("The channel doesn't allow this outreach yet: motivo_que_ninguem_traduziu.");
    expect(textLocal).toContain("motivo_que_ninguem_traduziu");
  });

});
