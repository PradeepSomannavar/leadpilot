import { describe, expect, it } from "vitest";

import {
  cssDaExtensaoDeTema,
  ESCOPO_DA_INSTALACAO,
  ESCOPO_DO_TEMA_DA_ORGANIZACAO,
  semAsChavesDaCorDeAcao,
  type TemaDeExtensao,
} from "@/lib/extensions/tema";

const themeWithAccent: TemaDeExtensao = {
  palette: "mist",
  claro: {
    "--color-bg": "#f6f6f4",
    "--color-border": "#e7e3da",
    "--color-text": "#1d1c19",
    "--color-accent": "var(--color-accent-600)",
    "--color-accent-600": "#33475b",
    "--color-accent-soft": "var(--color-accent-100)",
  },
  escuro: {
    "--color-bg": "#11151c",
    "--color-border": "#2a2f38",
    "--color-text": "#ececec",
    "--color-accent": "var(--color-accent-400)",
    "--color-accent-400": "#8fa8be",
    "--color-accent-soft": "var(--color-accent-900)",
  },
};

const cssOfPlatform = (theme: TemaDeExtensao | null) =>
  cssDaExtensaoDeTema(semAsChavesDaCorDeAcao(theme), ESCOPO_DA_INSTALACAO);

describe("platform theme — CSS falls within the scope of installation", () => {
  it("declares in `:root:root`, in light and in dark", () => {
    const { css, motivos: reasons } = cssOfPlatform(themeWithAccent);

    expect(reasons).toEqual([]);
    expect(css).not.toBeNull();
    expect(css).toContain(":root:root {");
    expect(css).toContain(':root:root[data-theme="dark"] {');
  });

  it("DO NOT use the organization selector — nor the `[data-tema-extensao]` marker", () => {
    const { css } = cssOfPlatform(themeWithAccent);

    expect(css).not.toBeNull();
    expect(css).not.toContain("body:has");
    expect(css).not.toContain("[data-tema-extensao]");
    for (const [selector] of ESCOPO_DO_TEMA_DA_ORGANIZACAO) {
      expect(css).not.toContain(selector);
    }
  });

  it("no `--color-accent*` key survives — action color is from the Brand screen", () => {
    const { css } = cssOfPlatform(themeWithAccent);

    expect(css).not.toBeNull();
    expect(css).not.toContain("--color-accent");

    expect(css).toContain("--color-bg: #f6f6f4");
    expect(css).toContain("--color-border: #e7e3da");
    expect(css).toContain("--color-text: #1d1c19");
    expect(css).toContain("--color-bg: #11151c");
    expect(css).toContain("--color-border: #2a2f38");
  });

  it("a theme that only declared accent does not emit any blocks", () => {
    const onlyAccent: TemaDeExtensao = {
      palette: "olive",
      claro: { "--color-accent": "var(--color-accent-600)" },
      escuro: { "--color-accent": "var(--color-accent-400)" },
    };

    expect(cssOfPlatform(onlyAccent)).toEqual({ css: null, motivos: [] });
  });

  it("no choice (null), nothing is output — the common case does not change", () => {
    expect(cssOfPlatform(null)).toEqual({ css: null, motivos: [] });
  });
});

describe("platform theme — organization scope remains intact (#1095)", () => {
  it("constructor without explicit scope still paints by organization marker", () => {
    const { css } = cssDaExtensaoDeTema(themeWithAccent);

    expect(css).not.toBeNull();
    expect(css).toContain("body:has([data-tema-extensao])");
    expect(css).toContain('[data-theme="dark"] body:has([data-tema-extensao])');


    expect(css).toContain("--color-accent-600: #33475b");
  });

  it("`semAsChavesDaCorDeAcao(null)` is null — the owner condition shortcut", () => {
    expect(semAsChavesDaCorDeAcao(null)).toBeNull();
  });
});
