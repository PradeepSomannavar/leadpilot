import { describe, expect, it } from "vitest";

import { avisosDaBusca } from "@/lib/mcp/tools/comercio";
import { buscarComRelaxamento } from "@/lib/catalogo/busca";

const STORE_WITHOUT_512 = [
  { codigo: "IP15P-128", nome: "iPhone 15 Pro 128GB", marca: "Apple", categoria: "Mobile" },
  { codigo: "IP15P-256", nome: "iPhone 15 Pro 256GB", marca: "Apple", categoria: "Mobile" },
];

describe("the two warnings add up, and relaxation comes first", () => {
  it("draw + relaxation together: the agent receives BOTH", () => {
    const m = avisosDaBusca({ empate: true, ignorados: ["512"] });
    expect(m).toMatch(/there's no product with 512 in this store's catalog\./);
    expect(m).toMatch(/Ask which one before giving a price\./);
  });

  it("relaxation comes BEFORE the draw — it is the strongest constraint", () => {
    const m = avisosDaBusca({ empate: true, ignorados: ["512"] });
    const whereRelax = m.indexOf("there's no product");
    const whereEmpate = m.indexOf("more than one product equally matches");

    expect(whereRelax, "o aviso de relaxamento sumiu da mensagem").toBeGreaterThanOrEqual(0);
    expect(whereEmpate, "o aviso de empate sumiu da mensagem").toBeGreaterThanOrEqual(0);
    expect(whereRelax).toBeLessThan(whereEmpate);
  });

  it("each one alone keeps going out alone", () => {
    expect(avisosDaBusca({ empate: true, ignorados: [] })).toMatch(/Ask which one before giving a price\./);
    expect(avisosDaBusca({ empate: true, ignorados: [] })).not.toMatch(/there's no product/);
    expect(avisosDaBusca({ empate: false, ignorados: ["2"] })).toMatch(/there's no product with 2 in this store's catalog\./);
    expect(avisosDaBusca({ empate: false, ignorados: ["2"] })).not.toMatch(/more than one product equally matches/);
  });

  it("exact search does not send any warning (positive control)", () => {


    expect(avisosDaBusca({ empate: false, ignorados: [] })).toBe("");
  });
});

describe("the REAL case that produces both at the same time", () => {
  it('"iphone 15 pro 512" in store without 512: relax and tie', () => {
    const r = buscarComRelaxamento(STORE_WITHOUT_512, "iphone 15 pro 512");

    expect(r.ignorados).toEqual(["512"]);
    expect(r.achados).toHaveLength(2);
    expect(r.achados[0]!.nota).toBe(r.achados[1]!.nota);

    const m = avisosDaBusca({
      empate: r.achados[0]!.nota === r.achados[1]!.nota,
      ignorados: r.ignorados,
    });
    expect(m, "the agent would ask 128 or 256 when the customer asked for 512").toMatch(/there's no product with 512/);
  });
});
