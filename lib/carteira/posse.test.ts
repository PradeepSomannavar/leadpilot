import { describe, expect, it } from "vitest";

import { decidirPosse } from "./posse";

function decisao(papel: string | null, donoDaConversa: boolean, contatoNaCarteira: boolean) {
  return decidirPosse({ papel, acao: "carteira", donoDaConversa, contatoNaCarteira, carteiraDeOutro: false });
}

describe("#3746 — quem pode mexer no cliente", () => {
  it("`agent` dono da CONVERSA pode", () => {
    expect(decisao("agent", true, false)).toEqual({ pode: true, motivo: "conversa" });
  });

  it("`agent` com o CONTATO na carteira dele pode", () => {
    expect(decisao("agent", false, true)).toEqual({ pode: true, motivo: "carteira" });
  });

  it("⭐ `agent` que não é dono de nada NÃO pode", () => {
    expect(decisao("agent", false, false)).toEqual({ pode: false, motivo: "fora_da_posse" });
  });

  it("as duas posses ao mesmo tempo continuam podendo (o OR não tem ordem)", () => {
    expect(decisao("agent", true, true).pode).toBe(true);
  });

  it("`manager` pode sem posse nenhuma — anti-regressão do que já funcionava", () => {
    expect(decisao("manager", false, false)).toEqual({ pode: true, motivo: "papel" });
  });

  it("`admin` pode sem posse nenhuma", () => {
    expect(decisao("admin", false, false)).toEqual({ pode: true, motivo: "papel" });
  });

  it("`viewer` não pode, mesmo com o contato na carteira dele", () => {
    expect(decisao("viewer", false, true)).toEqual({ pode: false, motivo: "fora_da_posse" });
  });

  it("papel ausente/desconhecido não pode — falha fechada", () => {
    expect(decisao(null, false, false).pode).toBe(false);
    expect(decisao("papel-que-nao-existe", false, false).pode).toBe(false);
  });
});

describe("doc 250 — a carteira de OUTRO vendedor não sai pela conversa", () => {
  const deOutro = (papel: string, acao: "carteira" | "follow_up") =>
    decidirPosse({ papel, acao, donoDaConversa: true, contatoNaCarteira: false, carteiraDeOutro: true });

  it("⭐ 1-B: `agent` com a conversa NÃO tira o cliente da carteira de um colega", () => {
    expect(deOutro("agent", "carteira")).toEqual({ pode: false, motivo: "carteira_de_outro" });
  });

  it("2-A: no follow-up a conversa basta, mesmo com o cliente na carteira de outro", () => {
    expect(deOutro("agent", "follow_up")).toEqual({ pode: true, motivo: "conversa" });
  });

  it("CONTROLE: `manager` tira o cliente da carteira de um colega", () => {
    expect(deOutro("manager", "carteira")).toEqual({ pode: true, motivo: "papel" });
  });

});
