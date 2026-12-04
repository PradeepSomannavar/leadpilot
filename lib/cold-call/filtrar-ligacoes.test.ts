import { describe, expect, it } from "vitest";

import { filtrarLigacoes } from "./filtrar-ligacoes";

const CALLS = [
  { id: "1", titulo: "Padaria São João", telefone: "+551199998765" },
  { id: "2", titulo: "Mercado Central", telefone: "+551191112222" },
  { id: "3", titulo: "Clínica Conceição", telefone: null },
];

const ids = (term: string) => filtrarLigacoes(CALLS, term).map((l) => l.id);

describe("Cold call: \"sao joao\" finds \"São João\" (#4167)", () => {
  it("Unaccented input retains accented deals in the queue", () => {
    expect(ids("sao joao")).toEqual(["1"]);
  });

  it("Uppercase unaccented input also matches", () => {
    expect(ids("SAO JOAO")).toEqual(["1"]);
  });

  it("Typing the accent produces the same result", () => {
    expect(ids("São João")).toEqual(["1"]);
  });

  it("Finds accented names without typing cedilla or tilde", () => {
    expect(ids("conceicao")).toEqual(["3"]);
  });

  it("Phone search still matches the typed substring", () => {
    expect(ids("8765")).toEqual(["1"]);
    expect(ids("+551191112222")).toEqual(["2"]);
  });

  it("A lead without a phone does not break search", () => {
    expect(filtrarLigacoes(CALLS, "clinica").map((l) => l.telefone)).toEqual([null]);
  });

  it("An absent term returns an empty list", () => {
    expect(ids("farmacia")).toEqual([]);
  });

  it("An empty term returns the full list with the same reference", () => {
    expect(filtrarLigacoes(CALLS, "")).toBe(CALLS);
    expect(filtrarLigacoes(CALLS, "  ")).toBe(CALLS);
  });
});
