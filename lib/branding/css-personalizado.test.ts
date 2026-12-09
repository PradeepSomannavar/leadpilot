import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ valorDaInstalacao: vi.fn() }));
vi.mock("@/lib/installation/config", () => ({ installationValue: mocks.valorDaInstalacao }));

import {
  CUSTOM_CSS_KEY,
  installationCustomCss,
  invalidateInstallationCustomCss,
  installationCssValidation,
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

    expect(await installationCustomCss()).toBe(".login { color: #123456; }");
    expect(await installationCustomCss()).toBe(".login { color: #123456; }");
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(1);
    expect(mocks.valorDaInstalacao).toHaveBeenCalledWith(CUSTOM_CSS_KEY);

    invalidateInstallationCustomCss();
    expect(await installationCustomCss()).toBe(".login { color: #654321; }");
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(2);
  });

  it("memoizes VALIDATED results, not just text: parses once per read", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: ".a { color: #123; }", fonte: "banco" });

    const first = await installationCssValidation();
    expect(first.css).toBe(":root:root .a { color: #123; }");
    expect(await installationCssValidation()).toBe(first);
    expect(mocks.valorDaInstalacao).toHaveBeenCalledTimes(1);
  });

  it("returns empty text when configuration has no stylesheet", async () => {
    mocks.valorDaInstalacao.mockResolvedValue({ valor: null, fonte: "ausente" });

    expect(await installationCustomCss()).toBe("");
  });
});
