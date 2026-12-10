import { describe, expect, it } from "vitest";

import { filterDestinations } from "./filter-destinations";

const DESTINOS = [
  { id: "1", rotulo: "João" },
  { id: "2", rotulo: "Maria Conceição" },
  { id: "3", rotulo: "5511999999999" },
  { id: "4", rotulo: "No name" },
  { id: "5", rotulo: "Begoña Müller" },
  { id: "6", rotulo: "Øyvind Strauß" },
];

describe("busca de destino do encaminhamento", () => {
  it("acha João quando se digita joao (#4072)", () => {
    expect(filterDestinations(DESTINOS, "joao")).toEqual([{ id: "1", rotulo: "João" }]);
  });

  it("ignora a caixa dos dois lados", () => {
    expect(filterDestinations(DESTINOS, "JOAO")).toEqual([{ id: "1", rotulo: "João" }]);
    expect(filterDestinations(DESTINOS, "joão").map((d) => d.id)).toEqual(["1"]);
  });

  it("acha o nome acentuado digitado sem cedilha nem til", () => {
    expect(filterDestinations(DESTINOS, "conceicao").map((d) => d.id)).toEqual(["2"]);
    expect(filterDestinations(DESTINOS, "MARIA").map((d) => d.id)).toEqual(["2"]);
  });

  it("continua achando pelo telefone", () => {
    expect(filterDestinations(DESTINOS, "9999").map((d) => d.id)).toEqual(["3"]);
  });

  it("termo vazio devolve a lista inteira, na ordem recebida", () => {
    expect(filterDestinations(DESTINOS, "")).toBe(DESTINOS);
    expect(filterDestinations(DESTINOS, "   ")).toBe(DESTINOS);
  });

  it("devolve lista vazia quando nada casa", () => {
    expect(filterDestinations(DESTINOS, "zzz")).toEqual([]);
  });
});

describe("letras além do português", () => {
  it("ñ e ü caem para a letra base", () => {
    expect(filterDestinations(DESTINOS, "begona").map((d) => d.id)).toEqual(["5"]);
    expect(filterDestinations(DESTINOS, "muller").map((d) => d.id)).toEqual(["5"]);
  });

  it("ø e ß seguem a régua do banco (o NFD sozinho não as decompõe)", () => {
    expect(filterDestinations(DESTINOS, "oyvind").map((d) => d.id)).toEqual(["6"]);
    expect(filterDestinations(DESTINOS, "strauss").map((d) => d.id)).toEqual(["6"]);
    expect(filterDestinations(DESTINOS, "Øyvind").map((d) => d.id)).toEqual(["6"]);
  });
});
