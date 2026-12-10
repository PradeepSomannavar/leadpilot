import { describe, expect, it } from "vitest";

import { filterOptions } from "./filter-options";

const OPTIONS = [
  { value: "t1", label: "Clínica Aurora (aurora)" },
  { value: "t2", label: "Padaria Conceição (conceicao)" },
  { value: "t3", label: "Loja Central (central)" },
];

describe("audit option filtering", () => {
  it("finds an accented company typed without accents (#4168)", () => {
    expect(filterOptions(OPTIONS, "clinica").map((o) => o.value)).toEqual(["t1"]);
    expect(filterOptions(OPTIONS, "conceicao").map((o) => o.value)).toEqual(["t2"]);
  });

  it("ignores case on both sides", () => {
    expect(filterOptions(OPTIONS, "CLÍNICA").map((o) => o.value)).toEqual(["t1"]);
    expect(filterOptions(OPTIONS, "loja").map((o) => o.value)).toEqual(["t3"]);
  });

  it("an empty term returns the whole list in received order", () => {
    expect(filterOptions(OPTIONS, "")).toBe(OPTIONS);
    expect(filterOptions(OPTIONS, "   ")).toBe(OPTIONS);
  });

  it("returns an empty list when nothing matches", () => {
    expect(filterOptions(OPTIONS, "zzz")).toEqual([]);
  });
});
