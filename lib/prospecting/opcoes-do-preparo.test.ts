import { describe, expect, it } from "vitest";

import { preparationOptions } from "./preparation-options";

describe("opcoesDoPreparo", () => {
  it("chave ausente (campanha antiga): verifica o site, mas NÃO gera prévia (doc 163, B)", () => {
    expect(preparationOptions({ niche: "x" })).toEqual({ avaliarSite: true, gerarPrevia: false });
    expect(preparationOptions(null)).toEqual({ avaliarSite: true, gerarPrevia: false });
    expect(preparationOptions(undefined)).toEqual({ avaliarSite: true, gerarPrevia: false });
  });
  it("busca nova (as duas chaves gravadas) = tudo ligado", () => {
    expect(preparationOptions({ avaliar_site: true, gerar_previa: true })).toEqual({
      avaliarSite: true,
      gerarPrevia: true,
    });
  });
  it("avaliação: só false explícito desliga; prévia: só true explícito liga", () => {
    expect(preparationOptions({ gerar_previa: false })).toEqual({ avaliarSite: true, gerarPrevia: false });
    expect(preparationOptions({ avaliar_site: false })).toEqual({ avaliarSite: false, gerarPrevia: false });
    expect(preparationOptions({ avaliar_site: "false", gerar_previa: "true" })).toEqual({
      avaliarSite: true,
      gerarPrevia: false,
    });
  });
  it("a prévia depende da avaliação", () => {
    expect(preparationOptions({ avaliar_site: false, gerar_previa: true }).gerarPrevia).toBe(false);
  });
});
