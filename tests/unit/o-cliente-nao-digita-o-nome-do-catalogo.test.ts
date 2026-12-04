import { describe, expect, it } from "vitest";

import { buscarComRelaxamento, ordenarPorRelevancia, pontuar, tokenizar } from "@/lib/catalogo/busca";

const CATALOG = [
  { codigo: "IP15-128-PRE", nome: "iPhone 15 128GB Preto", marca: "Apple", categoria: "Mobile" },
  { codigo: "IP15P-256-TIT", nome: "iPhone 15 Pro 256GB Titânio", marca: "Apple", categoria: "Mobile" },
  { codigo: "IP15PM-256-TIT", nome: "iPhone 15 Pro Max 256GB Titânio", marca: "Apple", categoria: "Mobile" },
  { codigo: "MBA-M3-256", nome: "MacBook Air M3 256GB", marca: "Apple", categoria: "Notebook" },
  { codigo: "PERF-212-VIP", nome: "212 VIP Men 100ml", marca: "Carolina Herrera", categoria: "Perfume" },
  { codigo: "PERF-212-SEXY", nome: "212 Sexy Men 100ml", marca: "Carolina Herrera", categoria: "Perfume" },
  { codigo: "PERF-1MI", nome: "1 Million 100ml", marca: "Paco Rabanne", categoria: "Perfume" },
  { codigo: "FONE-A54", nome: "Fone Bluetooth A54", marca: "Genérico", categoria: "Fone" },
];

const names = (query: string): string[] =>
  ordenarPorRelevancia(CATALOG, query).map((a) => a.produto.nome);

describe("the ability that the client said ELIMINATES those who don't have it", () => {
  it("whoever asks for 128 DOES NOT see 256 — not even in second place", () => {


    const r = names("iphone 15 128");

    expect(r).toEqual(["iPhone 15 128GB Preto"]);
    expect(r.join(" ")).not.toContain("256");
  });

  it("whoever asks for 256 doesn't see 128", () => {
    const r = names("iphone 15 pro 256");

    expect(r).toContain("iPhone 15 Pro 256GB Titânio");
    expect(r.join(" ")).not.toContain("128");
  });

  it("the number matches the pasted unit, but NOT a number that only starts the same", () => {
    expect(pontuar({ nome: "iPhone 15 128GB", codigo: "X" }, tokenizar("128"))).not.toBeNull();
    expect(pontuar({ nome: "Perfume 153ml", codigo: "X" }, tokenizar("15"))).toBeNull();
    expect(pontuar({ nome: "Memória 1256GB", codigo: "X" }, tokenizar("256"))).toBeNull();
  });
});

describe("the word is fuzzy — the customer makes a typo", () => {
  it('"ifone" finds iPhones', () => {
    const r = names("ifone 15");

    expect(r.length).toBeGreaterThan(0);
    expect(r.every((n) => n.startsWith("iPhone"))).toBe(true);
  });

  it('"ifone" prefers the iPhone to the Fone — the score is the QUALITY of the marriage', () => {
    const achados = ordenarPorRelevancia(CATALOG, "ifone");

    expect(achados[0]?.produto.nome).toContain("iPhone");
    const phone = achados.find((a) => a.produto.nome.startsWith("Fone"));
    const iphone = achados.find((a) => a.produto.nome.startsWith("iPhone"));
    if (phone && iphone) expect(iphone.nota).toBeGreaterThan(phone.nota);
  });

  it('"macbook air" finds the MacBook Air, and only it', () => {
    expect(names("macbook ar")).toEqual(["MacBook Air M3 256GB"]);
  });

  it("find by brand and category, not just by name", () => {


    expect(names("perfume 212")).toEqual(["212 Sexy Men 100ml", "212 VIP Men 100ml"]);
  });

  it("find it through the internal code, which is how the store asks", () => {
    expect(names("IP15P-256-TIT")).toContain("iPhone 15 Pro 256GB Titânio");
  });
});

describe("the number that is NOT an attribute cannot reset the search", () => {
  it('"I want 2 iPhone 15s" finds the iPhone 15 — the "2" is quantity, not capacity', () => {
    expect(names("quero 2 iphone 15")).toContain("iPhone 15 128GB Preto");
  });

  it('"I have 3000 to spend on an iPhone" doesn\'t reset because of the budget', () => {
    const r = names("tenho 3000 pra gastar num iphone");
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((n) => n.startsWith("iPhone"))).toBe(true);
  });

  it("⚠️ the number that EXISTS in the catalog continues to be deleted, and returns EMPTY", () => {


    const withMacBook = [...CATALOG, { codigo: "MBP-512", nome: "MacBook Pro 512GB", marca: "Apple", categoria: "Notebook" }];
    expect(ordenarPorRelevancia(withMacBook, "iphone 15 512")).toEqual([]);
  });

  it("⚠️ IN THE STORE THAT DOESN'T HAVE 512 ANYWHERE, the find is MARKED as relaxed", () => {
    const r = buscarComRelaxamento(CATALOG, "iphone 15 pro 512");
    expect(r.ignorados).toEqual(["512"]);
    expect(r.achados.length).toBeGreaterThan(0);
  });

  it("the search that finds WITHOUT relaxing does not score anything (positive control)", () => {


    const r = buscarComRelaxamento(CATALOG, "iphone 15 128");
    expect(r.ignorados).toEqual([]);
    expect(r.achados.map((a) => a.produto.nome)).toEqual(["iPhone 15 128GB Preto"]);
  });

  it('"I want 2 iPhone 15" is marked: the "2" was ignored', () => {
    const r = buscarComRelaxamento(CATALOG, "quero 2 iphone 15");
    expect(r.ignorados).toEqual(["2"]);
    expect(r.achados.length).toBeGreaterThan(0);
  });

  it("query that only turns on quantity does not return the entire catalog", () => {


    expect(names("quero 2")).toEqual([]);
  });
});

describe("what the search refuses — and refusing is the function", () => {
  it("product that does not exist returns NOTHING, not similar", () => {


    expect(names("geladeira brastemp")).toEqual([]);
  });

  it('"1 million" does not appear for those who requested 212', () => {


    const r = names("perfume 212 masculino");

    expect(r.join(" ")).not.toContain("1 Million");
  });

  it("Empty or noise-only query does not return the entire catalog", () => {
    expect(names("")).toEqual([]);
    expect(names("de do com para")).toEqual([]);
  });
});

describe("the tie is PRESERVED — the person who chooses is", () => {
  it('"iphone 15 pro 256" returns the Pro and Pro Max, both', () => {


    const achados = ordenarPorRelevancia(CATALOG, "iphone 15 pro 256");

    expect(achados).toHaveLength(2);
    expect(achados[0]?.nota).toBe(achados[1]?.nota);
  });

  it('"iphone 15 pro max 256" breaks the tie for the Pro Max', () => {


    expect(names("iphone 15 pro max 256")[0]).toBe("iPhone 15 Pro Max 256GB Titânio");
  });
});
