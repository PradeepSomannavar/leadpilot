import { describe, expect, it } from "vitest";

import { filtrarOpcoes } from "./filtrar-opcoes";

const OPTIONS = [
  { value: "t1", label: "Clínica Aurora (aurora)" },
  { value: "t2", label: "Padaria Conceição (conceicao)" },
  { value: "t3", label: "Loja Central (central)" },
];

describe("audit option filtering", () => {
  it("finds an accented company typed without accents (#4168)", () => {
    expect(filtrarOpcoes(OPTIONS, "clinica").map((o) => o.value)).toEqual(["t1"]);
    expect(filtrarOpcoes(OPTIONS, "conceicao").map((o) => o.value)).toEqual(["t2"]);
  });

  it("ignores case on both sides", () => {
    expect(filtrarOpcoes(OPTIONS, "CLÍNICA").map((o) => o.value)).toEqual(["t1"]);
    expect(filtrarOpcoes(OPTIONS, "loja").map((o) => o.value)).toEqual(["t3"]);
  });

  it("an empty term returns the whole list in received order", () => {
    expect(filtrarOpcoes(OPTIONS, "")).toBe(OPTIONS);
    expect(filtrarOpcoes(OPTIONS, "   ")).toBe(OPTIONS);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filtrarOpcoes(OPTIONS, "zzz")).toEqual([]);
  });
});
