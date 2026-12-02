import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ warn: vi.fn(), validacao: vi.fn(), validacaoEscura: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { warn: mocks.warn } }));

function mock(light: unknown, dark: unknown = { css: null, erro: null }) {
  vi.doMock("@/lib/branding/css-personalizado", () => ({
    validacaoDoCssDaInstalacao:
      light instanceof Error
        ? mocks.validacao.mockRejectedValue(light)
        : mocks.validacao.mockResolvedValue(light),
    validacaoDoCssEscuroDaInstalacao:
      dark instanceof Error
        ? mocks.validacaoEscura.mockRejectedValue(dark)
        : mocks.validacaoEscura.mockResolvedValue(dark),
  }));
}

beforeEach(() => {
  vi.resetModules();
  vi.doUnmock("@/lib/branding/css-personalizado");
  mocks.warn.mockReset();
  mocks.validacao.mockReset();
  mocks.validacaoEscura.mockReset();
});

async function stylesheet(disabled = false) {
  const { folhaPersonalizadaDaInstalacao: installationCustomStylesheet } = await import("./folha-personalizada");
  return installationCustomStylesheet(disabled);
}

describe("custom stylesheet in the root layout", () => {
  it("returns the validated stylesheet", async () => {
    mock({ css: ":root:root .a { color: #123; }", erro: null });
    expect(await stylesheet()).toBe(":root:root .a { color: #123; }");
  });

  it("applies both stylesheets: dark goes in the same <style> with its own scope", async () => {
    mock(
      { css: ":root:root .a { color: #123; }", erro: null },
      { css: ':root:root[data-theme="dark"] .a { color: #eee; }', erro: null },
    );
    expect(await stylesheet()).toBe(
      ':root:root .a { color: #123; }\n:root:root[data-theme="dark"] .a { color: #eee; }',
    );
  });

  it("dark-only stylesheet is also applied", async () => {
    mock(
      { css: null, erro: null },
      { css: ':root:root[data-theme="dark"] .a { color: #eee; }', erro: null },
    );
    expect(await stylesheet()).toBe(':root:root[data-theme="dark"] .a { color: #eee; }');
  });

  it("invalid stored stylesheet becomes no CSS with a warning", async () => {
    mock({ css: null, erro: "x" });
    expect(await stylesheet()).toBeNull();
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ codigo: "custom_css_invalid" }),
    );
  });

  it("invalid DARK stylesheet also blocks all CSS and names the field in the warning", async () => {
    mock({ css: ":root:root .a { color: #123; }", erro: null }, { css: null, erro: "x" });
    expect(await stylesheet()).toBeNull();
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ codigo: "custom_css_invalid", escopo: "escuro" }),
    );
  });


  it("validator load failure becomes no CSS with a warning, never an exception", async () => {
    vi.doMock("@/lib/branding/css-personalizado", () => {
      throw new Error("Cannot find module 'postcss'");
    });
    expect(await stylesheet()).toBeNull();
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ codigo: "custom_css_unavailable" }),
    );
  });

  it("failed reads also never throw", async () => {
    mock(new Error("banco fora"));
    expect(await stylesheet()).toBeNull();
  });



  it("neither root layout nor this module imports the validator statically", () => {
    for (const file of ["app/layout.tsx", "lib/branding/folha-personalizada.ts"]) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /^import[^;]*["'](?:@\/lib\/branding|\.)\/css-personalizado["']/m,
      );
    }
  });

  it("disabled (?sem_css=1) neither applies nor queries the stylesheet", async () => {
    mock({ css: ":root:root .a { color: #123; }", erro: null });
    expect(await stylesheet(true)).toBeNull();
    expect(mocks.validacao).not.toHaveBeenCalled();
    expect(mocks.validacaoEscura).not.toHaveBeenCalled();
  });
});
