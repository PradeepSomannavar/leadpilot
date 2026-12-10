import { describe, expect, it } from "vitest";

import { priceToCents } from "@/lib/schemas/products";

describe("price in free text becomes cents", () => {
  it("reads the shapes that the store writes", () => {
    expect(priceToCents("R$ 5.499,00")).toBe(549900);
    expect(priceToCents("5499,00")).toBe(549900);
    expect(priceToCents("5.499")).toBe(549900);
    expect(priceToCents("5499")).toBe(549900);
    expect(priceToCents("R$5.499,90")).toBe(549990);
  });

  it("understands the American format without confusing it with thousands", () => {
    expect(priceToCents("5,499.00")).toBe(549900);
    expect(priceToCents("1299.90")).toBe(129990);
  });

  it("small values, where scaling error is easier", () => {
    expect(priceToCents("49,90")).toBe(4990);
    expect(priceToCents("0,99")).toBe(99);
    expect(priceToCents("100")).toBe(10000);
  });

  it("ONE digit after the decimal point is a cent, not a thousand — that's what Excel outputs", () => {
    expect(priceToCents("1299,9")).toBe(129990);
    expect(priceToCents("1299.9")).toBe(129990);
    expect(priceToCents("49,9")).toBe(4990);
    expect(priceToCents("0,5")).toBe(50);


    expect(priceToCents("1.299,9")).toBe(129990);


    expect(priceToCents("5.499")).toBe(549900);
    expect(priceToCents("1.299")).toBe(129900);
  });

  it("REJECT the cell that has anything else next to the number", () => {
    expect(priceToCents("R$ 5.499,00 (promo ate 10)")).toBeNull();
    expect(priceToCents("de 89,90 por 49,90")).toBeNull();
    expect(priceToCents("5499,00 a vista")).toBeNull();
    expect(priceToCents("1e3")).toBeNull();
  });

  it("but the currency symbol and Excel space remain known noise", () => {


    expect(priceToCents("R$ 1.234.567,89")).toBe(123456789);
    expect(priceToCents("  99,90  ")).toBe(9990);

    expect(priceToCents("99,90\u00A0")).toBe(9990);
    expect(priceToCents("r$99,90")).toBe(9990);
  });

  it("REFUSE what you can't read, instead of guessing", () => {


    expect(priceToCents("")).toBeNull();
    expect(priceToCents("sob consulta")).toBeNull();
    expect(priceToCents("-50")).toBeNull();
    expect(priceToCents("R$")).toBeNull();
  });
});
