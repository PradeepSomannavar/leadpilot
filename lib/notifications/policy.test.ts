import { describe, expect, it } from "vitest";

import { shouldNotifyInbound } from "./policy";

describe("shouldNotifyInbound", () => {
  const base = {
    direction: "inbound" as const,
    conversationId: "c1",
    openConversationId: "c2",
    tabFocused: true,
  };

  it("emite inbound of outra conversation with the aba in foco", () => {
    expect(shouldNotifyInbound(base)).toBe(true);
  });

  it("pula inbound of the conversation já aberta in the aba in foco", () => {
    expect(shouldNotifyInbound({ ...base, openConversationId: "c1" })).toBe(false);
  });

  it("emite inbound of the conversation aberta if the aba NÃthe está in foco", () => {
    expect(shouldNotifyInbound({ ...base, openConversationId: "c1", tabFocused: false })).toBe(
      true,
    );
  });

  it("pula outbound", () => {
    expect(shouldNotifyInbound({ ...base, direction: "outbound" })).toBe(false);
  });

  it("pula payload sintético of reassinatura", () => {
    expect(shouldNotifyInbound({ ...base, tipo: "reassinado" })).toBe(false);
  });

  it("pula without conversationId", () => {
    expect(shouldNotifyInbound({ ...base, conversationId: null })).toBe(false);
  });



  it("pula the message of the histórico importado (marca string, the that the mapeador writes)", () => {
    expect(
      shouldNotifyInbound({ ...base, metadata: { historico_importado: "true" } }),
    ).toBe(false);
  });

  it("pula the marca in the forma booleana — é the mesma row in the jsonb", () => {
    expect(shouldNotifyInbound({ ...base, metadata: { historico_importado: true } })).toBe(false);
  });

  it("'false' in the marca, metadata nula or of outro formato NÃthe calam the aviso", () => {
    expect(shouldNotifyInbound({ ...base, metadata: { historico_importado: "false" } })).toBe(true);
    expect(shouldNotifyInbound({ ...base, metadata: null })).toBe(true);
    expect(shouldNotifyInbound({ ...base, metadata: [] })).toBe(true);
    expect(shouldNotifyInbound({ ...base, metadata: { outra_coisa: "true" } })).toBe(true);
  });
});
