import { describe, expect, it } from "vitest";

import { deriveTemplateContract } from "./template-contract";
import { mesclarValoresSalvos } from "./valores-salvos";

const contract = deriveTemplateContract({
  name: "aviso_debriefing_adv",
  language: "pt_BR",
  components: [
    { type: "HEADER", format: "IMAGE" },
    { type: "BODY", text: "Olá {{1}}, seu acesso está liberado." },
  ],
});

describe("Merge stored values", () => {
  it("Saves the media link under the address key", () => {
    expect(
      mesclarValoresSalvos(contract, {}, { "header:1": " https://exemplo.com/capa.jpg " }),
    ).toEqual({ ok: true, valores: { "header:1": "https://exemplo.com/capa.jpg" } });
  });

  it("Refuses to store body values, usually customer names", () => {
    expect(mesclarValoresSalvos(contract, {}, { "1": "Maria" })).toEqual({
      ok: false,
      motivo: "chave_nao_e_midia",
      chave: "1",
    });
  });

  it("Rejects links the platform cannot download", () => {
    for (const bad of ["http://exemplo.com/a.jpg", "capa.jpg", "https://"]) {
      expect(mesclarValoresSalvos(contract, {}, { "header:1": bad })).toMatchObject({
        ok: false,
        motivo: "link_invalido",
      });
    }
  });

  it("An empty value forgets the stored link", () => {
    expect(
      mesclarValoresSalvos(contract, { "header:1": "https://exemplo.com/velha.jpg" }, { "header:1": "" }),
    ).toEqual({ ok: true, valores: {} });
  });

  it("Discards a stored value for a slot no longer containing media", () => {
    const onlyText = deriveTemplateContract({
      name: "aviso_debriefing_adv",
      language: "pt_BR",
      components: [{ type: "HEADER", format: "TEXT", text: "Alert" }],
    });
    expect(
      mesclarValoresSalvos(onlyText, { "header:1": "https://exemplo.com/capa.jpg" }, {}),
    ).toEqual({ ok: true, valores: {} });
  });
});
