import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ valorDaInstalacao: vi.fn() }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: mocks.valorDaInstalacao }));

import {
  CHAVE_CSS_PERSONALIZADO,
  cssPersonalizadoDaInstalacao,
  invalidarCssPersonalizadoDaInstalacao,
  validacaoDoCssDaInstalacao,
} from "./css-personalizado";

type MemoState = typeof globalThis & {
  __cssPersonalizadoDaInstalacao?: unknown;
  __geracaoCssPersonalizadoDaInstalacao?: number;
};

const state = globalThis as MemoState;

describe("reading installation custom CSS", () => {
  beforeEach(() => {
    delete state.__cssPersonalizadoDaInstalacao;
    state.__geracaoCssPersonalizadoDaInstalacao = 0;
    mocks.valorDaInstalacao.mockReset();
  });

  it("uses the configuration key and keeps memo until write invalidation", async () => {
    mocks.valorDaInstalacao
      .mockResolvedValueOnce({ valor: ".login { color: #123456; }", fonte: "banco" })
      .mockResolvedValueOnce({ valor: ".login { color: #654321; }", fonte: "banco" });

    expect(await cssPersonalizadoDaInstalacao()).toBe(".login { color: #123456; }");
    expect(await cssPersonalizadoDaInstalacao()).toBe(".login { color: #123456; }");
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(1);
    expect(mocks.valorDaInstalacao).toHaveBeenCalledWith(CHAVE_CSS_PERSONALIZADO);

    invalidarCssPersonalizadoDaInstalacao();
    expect(await cssPersonalizadoDaInstalacao()).toBe(".login { color: #654321; }");
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(2);
  });

  it("memoizes VALIDATED results, not just text: parses once per read", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: ".a { color: #123; }", fonte: "banco" });

    const first = await validacaoDoCssDaInstalacao();
    expect(first.css).toBe(":root:root .a { color: #123; }");
    expect(await validacaoDoCssDaInstalacao()).toBe(first);
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(1);
  });

  it("returns empty text when configuration has no stylesheet", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: null, fonte: "ausente" });

    expect(await cssPersonalizadoDaInstalacao()).toBe("");
  });
});
