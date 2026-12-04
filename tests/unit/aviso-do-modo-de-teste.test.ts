import { describe, expect, it } from "vitest";

import { decidirAvisoDoModoDeTeste } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";

const CHANNEL_EMPTY = { mode: "pre_go_live" as const, testNumbersCount: 0 };
const CHANNEL_WITH_TWO = { mode: "pre_go_live" as const, testNumbersCount: 2 };

const OF_TEAM = "+5511987654321";
const OF_PARTNER = "+5511977776666";
const AUTHORIZED = [OF_TEAM, OF_PARTNER];

const OF_OUT = "+5511955554444";

describe("decidirAvisoDoModoDeTeste", () => {
  it("test mode with empty list: the AI does not respond to anyone", () => {
    expect(decidirAvisoDoModoDeTeste({ acesso: CHANNEL_EMPTY })).toEqual({ tipo: "lista_vazia" });
  });

  it("channel open to the public: no warning", () => {
    expect(
      decidirAvisoDoModoDeTeste({ acesso: { mode: "open", testNumbersCount: 0 } }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("legacy allowlist is not test mode, even without any number", () => {
    expect(
      decidirAvisoDoModoDeTeste({ acesso: { mode: "allowlist", testNumbersCount: 0 } }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("unmeasured state does not indicate: null mode or count", () => {
    expect(decidirAvisoDoModoDeTeste({ acesso: null })).toEqual({ tipo: "nenhum" });
    expect(decidirAvisoDoModoDeTeste({ acesso: { mode: null, testNumbersCount: 0 } })).toEqual({
      tipo: "nenhum",
    });
    expect(
      decidirAvisoDoModoDeTeste({ acesso: { mode: "pre_go_live", testNumbersCount: null } }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("test mode with numbers and WITHOUT the number under test: nothing to say", () => {
    expect(decidirAvisoDoModoDeTeste({ acesso: CHANNEL_WITH_TWO })).toEqual({ tipo: "nenhum" });
    expect(
      decidirAvisoDoModoDeTeste({ acesso: CHANNEL_WITH_TWO, numerosDeTeste: AUTHORIZED }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("the number of those who test IS on the list: no warning", () => {
    expect(
      decidirAvisoDoModoDeTeste({
        acesso: CHANNEL_WITH_TWO,
        numerosDeTeste: AUTHORIZED,
        numeroEmTeste: OF_TEAM,
      }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("the same person with the ninth digit less remains authorized", () => {
    expect(
      decidirAvisoDoModoDeTeste({
        acesso: CHANNEL_WITH_TWO,
        numerosDeTeste: AUTHORIZED,
        numeroEmTeste: OF_TEAM.replace("9", ""),
      }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("number outside the list: says WHICH number does not receive a response", () => {
    expect(
      decidirAvisoDoModoDeTeste({
        acesso: CHANNEL_WITH_TWO,
        numerosDeTeste: AUTHORIZED,
        numeroEmTeste: OF_OUT,
      }),
    ).toEqual({ tipo: "numero_fora_da_lista", numero: OF_OUT });
  });

  it("number entered without DDI is not charged", () => {
    expect(
      decidirAvisoDoModoDeTeste({
        acesso: CHANNEL_WITH_TWO,
        numerosDeTeste: AUTHORIZED,
        numeroEmTeste: "99999-8888",
      }),
    ).toEqual({ tipo: "nenhum" });
  });

  it("unread list (without permission or error) does not become 'out of list'", () => {
    expect(
      decidirAvisoDoModoDeTeste({
        acesso: CHANNEL_WITH_TWO,
        numerosDeTeste: null,
        numeroEmTeste: OF_OUT,
      }),
    ).toEqual({ tipo: "nenhum" });
  });
});
