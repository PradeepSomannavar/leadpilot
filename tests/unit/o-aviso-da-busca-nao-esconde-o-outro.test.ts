import { describe, expect, it } from "vitest";

import { avisosDaBusca } from "@/lib/mcp/tools/comercio";
import { buscarComRelaxamento } from "@/lib/catalogo/busca";

const LOJA_SEM_512 = [
  { codigo: "IP15P-128", nome: "iPhone 15 Pro 128GB", marca: "Apple", categoria: "Mobile" },
  { codigo: "IP15P-256", nome: "iPhone 15 Pro 256GB", marca: "Apple", categoria: "Mobile" },
];

describe("os dois avisos somam, e o relaxamento vem primeiro", () => {
  it("empate + relaxamento juntos: o agente recebe OS DOIS", () => {
    const m = avisosDaBusca({ empate: true, ignorados: ["512"] });
    expect(m).toMatch(/there's no product with 512 in this store's catalog\./);
    expect(m).toMatch(/Ask which one before giving a price\./);
  });

  it("o relaxamento vem ANTES do empate — é a restrição mais forte", () => {
    const m = avisosDaBusca({ empate: true, ignorados: ["512"] });
    const ondeRelax = m.indexOf("there's no product");
    const ondeEmpate = m.indexOf("more than one product equally matches");

    expect(ondeRelax, "o aviso de relaxamento sumiu da mensagem").toBeGreaterThanOrEqual(0);
    expect(ondeEmpate, "o aviso de empate sumiu da mensagem").toBeGreaterThanOrEqual(0);
    expect(ondeRelax).toBeLessThan(ondeEmpate);
  });

  it("cada um sozinho continua saindo sozinho", () => {
    expect(avisosDaBusca({ empate: true, ignorados: [] })).toMatch(/Ask which one before giving a price\./);
    expect(avisosDaBusca({ empate: true, ignorados: [] })).not.toMatch(/there's no product/);
    expect(avisosDaBusca({ empate: false, ignorados: ["2"] })).toMatch(/there's no product with 2 in this store's catalog\./);
    expect(avisosDaBusca({ empate: false, ignorados: ["2"] })).not.toMatch(/more than one product equally matches/);
  });

  it("busca exata não manda aviso nenhum (controle positivo)", () => {
    // Sem isto, "avisa sempre" satisfaria os casos acima — e aviso que aparece
    // toda vez vira ruído que o modelo aprende a ignorar.
    expect(avisosDaBusca({ empate: false, ignorados: [] })).toBe("");
  });
});

describe("o caso REAL que produz os dois ao mesmo tempo", () => {
  it('"iphone 15 pro 512" na loja sem 512: relaxa E empata', () => {
    const r = buscarComRelaxamento(LOJA_SEM_512, "iphone 15 pro 512");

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
