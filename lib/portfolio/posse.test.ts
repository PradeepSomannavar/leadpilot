import { describe, expect, it } from "vitest";

import { decideOwnership } from "./ownership";

function decision(role: string | null, ownerOfConversation: boolean, contactInPortfolio: boolean) {
  return decideOwnership({ papel: role, acao: "carteira", donoDaConversa: ownerOfConversation, contatoNaCarteira: contactInPortfolio, carteiraDeOutro: false });
}

describe("#3746 — who may modify the customer", () => {
  it("`agent` owning the CONVERSATION is allowed", () => {
    expect(decision("agent", true, false)).toEqual({ pode: true, motivo: "conversa" });
  });

  it("`agent` with the CONTACT in their portfolio is allowed", () => {
    expect(decision("agent", false, true)).toEqual({ pode: true, motivo: "carteira" });
  });

  it("⭐ `agent` owning neither is NOT allowed", () => {
    expect(decision("agent", false, false)).toEqual({ pode: false, motivo: "fora_da_posse" });
  });

  it("both ownership facts still allow access: OR is order-independent", () => {
    expect(decision("agent", true, true).pode).toBe(true);
  });

  it("`manager` without ownership is allowed, preserving existing behavior", () => {
    expect(decision("manager", false, false)).toEqual({ pode: true, motivo: "papel" });
  });

  it("`admin` without ownership is allowed", () => {
    expect(decision("admin", false, false)).toEqual({ pode: true, motivo: "papel" });
  });

  it("`viewer` is denied even with the contact in their portfolio", () => {
    expect(decision("viewer", false, true)).toEqual({ pode: false, motivo: "fora_da_posse" });
  });

  it("absent/unknown roles are denied: fail closed", () => {
    expect(decision(null, false, false).pode).toBe(false);
    expect(decision("papel-que-nao-existe", false, false).pode).toBe(false);
  });
});

describe("doc 250 — conversation ownership cannot remove another seller's portfolio", () => {
  const ofOther = (role: string, action: "carteira" | "follow_up") =>
    decideOwnership({ papel: role, acao: action, donoDaConversa: true, contatoNaCarteira: false, carteiraDeOutro: true });

  it("⭐ 1-B: conversation-owning `agent` cannot take a colleague's portfolio customer", () => {
    expect(ofOther("agent", "carteira")).toEqual({ pode: false, motivo: "carteira_de_outro" });
  });

  it("2-A: conversation ownership suffices for follow-up even with another portfolio owner", () => {
    expect(ofOther("agent", "follow_up")).toEqual({ pode: true, motivo: "conversa" });
  });

  it("CONTROL: `manager` can remove a colleague's portfolio customer", () => {
    expect(ofOther("manager", "carteira")).toEqual({ pode: true, motivo: "papel" });
  });

});
