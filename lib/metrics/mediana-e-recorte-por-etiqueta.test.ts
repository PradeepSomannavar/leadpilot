import { describe, expect, it } from "vitest";

import {
  contactHasTag,
  median,
  normalizeTag,
} from "./mediana-e-recorte-por-etiqueta";

describe("mediana — the valor of the meio, with the ausência preservada", () => {
  it("amostra VAZIA returns null — nãthe medida, NEVER zero", () => {
    expect(median([])).toBeNull();


    expect(median([])).not.toBe(0);
  });

  it("amostra of the elemento é ela mesma", () => {
    expect(median([42])).toBe(42);
  });

  it("tamanho ÍMPAR returns the elemento of the meio", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([900, 60, 300, 120, 30])).toBe(120);
  });

  it("tamanho PAR returns the méday of the DOIS of the meio", () => {

    expect(median([60, 120, 300, 900])).toBe(210);

    expect(median([60, 120, 300, 900])).not.toBe(345);
  });

  it("the MÉday of the atendimento longo nãthe arrasta the mediana", () => {


    const sample = [10, 20, 30, 25 * 86_400 + 1800];
    expect(median(sample)).toBe(25);
    expect(sample.reduce((a, b) => a + b, 0) / sample.length).toBeGreaterThan(1000);
  });

  it("nãthe muta the amostra of quem chama", () => {
    const sample = [3, 1, 2];
    median(sample);
    expect(sample).toEqual([3, 1, 2]);
  });
});

describe("normalizarEtiqueta — the porta of the rota", () => {
  it("espaçthe of the pontas saem", () => {
    expect(normalizeTag("  fornecedor  ")).toBe("fornecedor");
  });

  it("vazio and só-espaçthe sãthe AUSÊNCIA of etiqueta, nãthe etiqueta vazia", () => {
    expect(normalizeTag("")).toBeNull();
    expect(normalizeTag("   ")).toBeNull();
    expect(normalizeTag(null)).toBeNull();
    expect(normalizeTag(undefined)).toBeNull();
  });

  it("the caixa é PRESERVADA aqui — quem compara in caixa baixa é the predicado", () => {
    expect(normalizeTag("Supplier")).toBe("Supplier");
  });
});

describe("contatoCarregaEtiqueta — the predicado of the recorte", () => {
  it("acha the etiqueta exata", () => {
    expect(contactHasTag(["cliente", "fornecedor"], "fornecedor")).toBe(true);
  });

  it("the comparaçãthe é normalizada of the DOIS lados — `Fornecedor ` of the operador casa", () => {
    expect(contactHasTag([" Fornecedor "], "fornecedor")).toBe(true);
    expect(contactHasTag(["fornecedor"], " FORNECEDOR ")).toBe(true);
  });

  it("nãthe casa etiqueta parecida, só the igual", () => {
    expect(contactHasTag(["fornecedores"], "fornecedor")).toBe(false);
    expect(contactHasTag(["fornecedor_antigo"], "fornecedor")).toBe(false);
  });

  it("contact without tags (null/vazio/outro tipo) NEVER é excluíof the", () => {
    expect(contactHasTag(null, "fornecedor")).toBe(false);
    expect(contactHasTag(undefined, "fornecedor")).toBe(false);
    expect(contactHasTag([], "fornecedor")).toBe(false);
    expect(contactHasTag(["cliente"], "fornecedor")).toBe(false);
  });

  it("without etiqueta pedida ninguém leaves of the conta — the nãthe-case é the recorte disabled", () => {
    expect(contactHasTag(["fornecedor"], null)).toBe(false);
    expect(contactHasTag(["fornecedor"], "")).toBe(false);
    expect(contactHasTag(["fornecedor"], "   ")).toBe(false);
  });
});
