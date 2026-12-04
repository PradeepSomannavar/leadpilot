import { describe, expect, it } from "vitest";

import { precoParaCentavos } from "@/lib/schemas/produtos";

describe("price in free text becomes cents", () => {
  it("reads the shapes that the store writes", () => {
    expect(precoParaCentavos("R$ 5.499,00")).toBe(549900);
    expect(precoParaCentavos("5499,00")).toBe(549900);
    expect(precoParaCentavos("5.499")).toBe(549900);
    expect(precoParaCentavos("5499")).toBe(549900);
    expect(precoParaCentavos("R$5.499,90")).toBe(549990);
  });

  it("understands the American format without confusing it with thousands", () => {
    expect(precoParaCentavos("5,499.00")).toBe(549900);
    expect(precoParaCentavos("1299.90")).toBe(129990);
  });

  it("small values, where scaling error is easier", () => {
    expect(precoParaCentavos("49,90")).toBe(4990);
    expect(precoParaCentavos("0,99")).toBe(99);
    expect(precoParaCentavos("100")).toBe(10000);
  });

  it("ONE digit after the decimal point is a cent, not a thousand — that's what Excel outputs", () => {
    expect(precoParaCentavos("1299,9")).toBe(129990);
    expect(precoParaCentavos("1299.9")).toBe(129990);
    expect(precoParaCentavos("49,9")).toBe(4990);
    expect(precoParaCentavos("0,5")).toBe(50);


    expect(precoParaCentavos("1.299,9")).toBe(129990);


    expect(precoParaCentavos("5.499")).toBe(549900);
    expect(precoParaCentavos("1.299")).toBe(129900);
  });

  it("REJECT the cell that has anything else next to the number", () => {
    expect(precoParaCentavos("R$ 5.499,00 (promo ate 10)")).toBeNull();
    expect(precoParaCentavos("de 89,90 por 49,90")).toBeNull();
    expect(precoParaCentavos("5499,00 a vista")).toBeNull();
    expect(precoParaCentavos("1e3")).toBeNull();
  });

  it("but the currency symbol and Excel space remain known noise", () => {


    expect(precoParaCentavos("R$ 1.234.567,89")).toBe(123456789);
    expect(precoParaCentavos("  99,90  ")).toBe(9990);

    expect(precoParaCentavos("99,90\u00A0")).toBe(9990);
    expect(precoParaCentavos("r$99,90")).toBe(9990);
  });

  it("REFUSE what you can't read, instead of guessing", () => {


    expect(precoParaCentavos("")).toBeNull();
    expect(precoParaCentavos("sob consulta")).toBeNull();
    expect(precoParaCentavos("-50")).toBeNull();
    expect(precoParaCentavos("R$")).toBeNull();
  });
});
