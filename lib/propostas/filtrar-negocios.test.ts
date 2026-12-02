import { describe, expect, it } from "vitest";

import { filtrarNegocios } from "./filtrar-negocios";

const contact = (name: string | null, phone_number: string | null = null) => ({
  name,
  display_name: null,
  phone_number,
});

const DEALS = [
  { id: "1", title: "Reforma da cozinha", contact: contact("João Conceição") },
  { id: "2", title: "Instalação elétrica", contact: contact("Maria") },
  { id: "3", title: null, contact: contact(null, "5511999999999") },
  { id: "4", title: "Pintura", contact: null },
];

describe("busca de negócio da nova proposta", () => {
  it("acha João Conceição quando se digita joao (#4413)", () => {
    expect(filtrarNegocios(DEALS, "joao").map((n) => n.id)).toEqual(["1"]);
    expect(filtrarNegocios(DEALS, "conceicao").map((n) => n.id)).toEqual(["1"]);
  });

  it("acha Instalação elétrica quando se digita instalacao (#4413)", () => {
    expect(filtrarNegocios(DEALS, "instalacao").map((n) => n.id)).toEqual(["2"]);
    expect(filtrarNegocios(DEALS, "eletrica").map((n) => n.id)).toEqual(["2"]);
  });

  it("ignora a caixa e o acento dos dois lados", () => {
    expect(filtrarNegocios(DEALS, "JOÃO").map((n) => n.id)).toEqual(["1"]);
    expect(filtrarNegocios(DEALS, "INSTALACAO").map((n) => n.id)).toEqual(["2"]);
  });

  it("continua achando pelo telefone", () => {
    expect(filtrarNegocios(DEALS, "9999").map((n) => n.id)).toEqual(["3"]);
  });

  it("termo vazio devolve a lista inteira, na ordem recebida", () => {
    expect(filtrarNegocios(DEALS, "")).toBe(DEALS);
    expect(filtrarNegocios(DEALS, "   ")).toBe(DEALS);
  });

  it("devolve lista vazia quando nada casa", () => {
    expect(filtrarNegocios(DEALS, "zzz")).toEqual([]);
  });
});
