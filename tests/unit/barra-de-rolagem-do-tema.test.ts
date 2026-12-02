// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PALETTES, type PaletteDef } from "@/app/design/lib/tokens";
import {
  CHAVES_DE_TOKEN_DO_TEMA,
  cssDaExtensaoDeTema,
  ESCOPO_DO_TEMA_DA_ORGANIZACAO,
  PALETAS_DE_TEMA,
} from "@/lib/extensions/tema";

const CSS = readFileSync(join(__dirname, "..", "..", "app", "globals.css"), "utf8");


function regionOfBar(): string {
  const start = CSS.indexOf("/* Scrollbar");
  expect(start, "o bloco da barra de rolagem sumiu de `app/globals.css`").toBeGreaterThan(-1);
  const end = CSS.indexOf("/* ---- XYFlow", start);
  expect(end, "o bloco da barra perdeu o vizinho que delimita o fim dele").toBeGreaterThan(start);
  return CSS.slice(start, end);
}



function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "");
}


function blockOf(region: string, selector: string): string {
  const start = region.indexOf(`\n  ${selector} {`);
  expect(start, `não achei a regra \`${selector}\` no bloco da barra`).toBeGreaterThan(-1);
  const end = region.indexOf("\n  }", start);
  return region.slice(start, end);
}


function tokensUsados(text: string): string[] {
  return [...new Set([...text.matchAll(/var\((--color-[a-z0-9-]+)\)/g)].map((m) => m[1]!))];
}

const TOKEN_OF_SUPERFICIE: Record<string, string> = {
  bg: "--color-bg",
  surface: "--color-surface",
  surfaceElevated: "--color-surface-elevated",
  text: "--color-text",
  textMuted: "--color-text-muted",
  border: "--color-border",
};

function tokenOf(field: string): string {
  const token = TOKEN_OF_SUPERFICIE[field];
  expect(
    token,
    `campo novo em PALETTES.surfaces: \`${field}\` — diga a que token do CSS ele corresponde`,
  ).toBeDefined();
  return token!;
}


function tokensOfPalette(palette: PaletteDef): string[] {
  const ofLight = Object.keys(palette.surfaces.light).map(tokenOf);
  const ofDark = new Set(Object.keys(palette.surfaces.dark).map(tokenOf));
  return ofLight.filter((token) => ofDark.has(token));
}

function luminancia(hex: string): number {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((c) => c + c)
          .join("")
      : value;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const channel = parseInt(full.slice(i, i + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminancia(a), luminancia(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

describe("the scrollbar reads the theme, not the fixed neutrals", () => {
  it("does not quote any `--color-neutral-*` in the slash block", () => {


    expect(withoutComments(regionOfBar())).not.toMatch(/--color-neutral-/);
  });

  it("colors the bar (`scrollbar-color`) with the theme's border token", () => {
    const universal = blockOf(regionOfBar(), "*");
    expect(universal).toMatch(/scrollbar-color:\s*var\(--color-border\)\s+transparent\s*;/);
  });

  it("paints WebKit thumb with the same edge token", () => {
    const polegar = blockOf(regionOfBar(), "::-webkit-scrollbar-thumb");
    expect(polegar).toMatch(/background-color:\s*var\(--color-border\)\s*;/);
  });

  it("thumb hover also goes out of theme", () => {
    const hover = blockOf(regionOfBar(), "::-webkit-scrollbar-thumb:hover");
    expect(tokensUsados(hover).length).toBeGreaterThan(0);
  });

  it("there is no separate dark block: the token already exchanges with `[data-theme]`", () => {


    expect(withoutComments(regionOfBar())).not.toMatch(/\[data-theme="dark"\]/);
  });
});

describe("the chosen token exists where the extension can declare it", () => {
  const tokensOfBar = (): string[] => tokensUsados(withoutComments(regionOfBar()));

  it("the bar uses at least one token", () => {
    expect(tokensOfBar().length).toBeGreaterThan(0);
  });

  it("every slash token is in the extension theme's closed allowlist", () => {
    const allowlist = new Set<string>(CHAVES_DE_TOKEN_DO_TEMA);
    for (const token of tokensOfBar()) {
      expect(allowlist.has(token), `\`${token}\` não é sobrescrevível por um tema de extensão`).toBe(
        true,
      );
    }
  });

  it("the five palettes are the same as the theme's allowlist", () => {
    expect(Object.keys(PALETTES).sort()).toEqual([...PALETAS_DE_TEMA].sort());
  });

  it("every bar token is declared by the five palettes, in both themes", () => {


    for (const [name, palette] of Object.entries(PALETTES)) {
      const declared = new Set(tokensOfPalette(palette));
      for (const token of tokensOfBar()) {
        expect(declared.has(token), `a paleta \`${name}\` não declara \`${token}\``).toBe(true);
      }
    }
  });

  it("the tone of the bar does not disappear over the background, in the five palettes and in the two themes", () => {
    for (const [name, palette] of Object.entries(PALETTES)) {
      for (const theme of ["light", "dark"] as const) {
        const reason = contrast(palette.surfaces[theme].border, palette.surfaces[theme].bg);
        expect(
          reason,
          `paleta \`${name}\` (${theme}): borda e fundo em ${reason.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(1.15);
      }
    }
  });
});

describe("the organization theme reaches `<html>`, where the page bar lives", () => {
  const BORDER = { claro: "#dddbd3", escuro: "#2c2b27" } as const;

  function build(theme: "light" | "dark", withMarcador: boolean): void {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    document.documentElement.setAttribute("data-theme", theme);
    const padrao = document.createElement("style");
    padrao.textContent =
      ':root { --color-border: #e7e3da; } [data-theme="dark"] { --color-border: #33312a; }';
    document.head.appendChild(padrao);
    if (!withMarcador) return;
    const { css } = cssDaExtensaoDeTema({
      palette: "mist",
      claro: { "--color-border": BORDER.claro },
      escuro: { "--color-border": BORDER.escuro },
    });
    expect(css).not.toBeNull();
    const marcador = document.createElement("div");
    marcador.setAttribute("data-tema-extensao", "");
    const style = document.createElement("style");
    style.textContent = css!;
    marcador.appendChild(style);
    document.body.appendChild(marcador);
  }

  const borderOfHtml = (): string =>
    getComputedStyle(document.documentElement).getPropertyValue("--color-border").trim();

  it("With the chosen theme, `<html>` reads the edge of the theme in light and dark", () => {
    build("light", true);
    expect(borderOfHtml()).toBe(BORDER.claro);
    build("dark", true);
    expect(borderOfHtml()).toBe(BORDER.escuro);
  });

  it("without the marker, `<html>` remains in the product's default (those who didn't choose it don't change)", () => {
    build("light", false);
    expect(borderOfHtml()).toBe("#e7e3da");
    build("dark", false);
    expect(borderOfHtml()).toBe("#33312a");
  });

  it("`<body>` remains in scope: it is what gives precedence over a topic in `<html>`", () => {
    for (const [selector] of ESCOPO_DO_TEMA_DA_ORGANIZACAO) {
      expect(selector).toMatch(/body:has\(\[data-tema-extensao\]\)/);
    }
  });
});
