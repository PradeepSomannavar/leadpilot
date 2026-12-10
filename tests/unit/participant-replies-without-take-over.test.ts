import { describe, expect, it } from "vitest";

import { composerLockedUntilTakeover } from "@/lib/inbox/block-until-take-over";

describe("o convite libera a resposta sem tomar o atendimento (#2542)", () => {
  const entrada = { ligada: true, donoDaConversa: "dona", atendenteId: "colega" };

  it("participação ativa permite responder com o bloqueio até assumir ligado", () => {
    expect(composerLockedUntilTakeover({ ...entrada, participanteAtivo: true })).toBe(false);
  });

  it("sem convite ou depois da remoção, a conversa de outra pessoa segue travada", () => {
    expect(composerLockedUntilTakeover({ ...entrada, participanteAtivo: false })).toBe(true);
    expect(composerLockedUntilTakeover(entrada)).toBe(true);
  });
});
