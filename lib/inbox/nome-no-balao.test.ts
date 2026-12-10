import { describe, expect, it } from "vitest";

import { senderFirstName } from "./name-in-bubble";

describe("#4031 — primeiro nome de quem enviou", () => {
  it("nome composto vira o primeiro nome", () => {
    expect(senderFirstName("Andreia Cristina de Souza")).toBe("Andreia");
  });

  it("espaço em volta não vaza para o rótulo", () => {
    expect(senderFirstName("  Thamyres  ")).toBe("Thamyres");
  });

  it("nome de uma palavra sai inteiro", () => {
    expect(senderFirstName("Thamyres")).toBe("Thamyres");
  });

  it("tab e espaço duplo separam como espaço simples (nome colado do Google)", () => {
    expect(senderFirstName("Andreia\tCristina")).toBe("Andreia");
    expect(senderFirstName("Andreia    Cristina")).toBe("Andreia");
  });

  it("nome em branco, nulo ou ausente devolve null — o balão cai em 'Atendente'", () => {
    expect(senderFirstName("")).toBeNull();
    expect(senderFirstName("   ")).toBeNull();
    expect(senderFirstName(null)).toBeNull();
    expect(senderFirstName(undefined)).toBeNull();
  });

  it("o que não é texto não vira rótulo (JSONB pode trazer qualquer coisa)", () => {
    expect(senderFirstName(42)).toBeNull();
    expect(senderFirstName({ nome: "Andreia" })).toBeNull();
    expect(senderFirstName(["Andreia"])).toBeNull();
  });
});
