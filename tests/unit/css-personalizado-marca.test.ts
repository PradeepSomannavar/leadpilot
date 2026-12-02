import { describe, expect, it } from "vitest";

import {
  CSS_PERSONALIZADO_MAX_BYTES,
  PROPRIEDADES_VISUAIS,
  validarCssPersonalizado,
} from "@/lib/branding/css-personalizado";

describe("Installation custom CSS", () => {
  it("accepts cosmetic rules and scopes them to the installation document", () => {
    const result = validarCssPersonalizado(
      ".text-muted-foreground { color: #52645a; }\n.rounded-md:hover { border-radius: 12px; }",
    );

    expect(result.erro).toBeNull();
    expect(result.regras).toBe(2);
    expect(result.declaracoes).toBe(2);
    expect(result.css).toContain(":root:root .text-muted-foreground");
    expect(result.css).toContain(":root:root .rounded-md:hover");

    const child = validarCssPersonalizado(".card > .card-title { color: #52645a; }");
    expect(child.erro).toBeNull();
    expect(child.css).toContain(":root:root .card > .card-title");
  });

  it("does not inject a sheet when the field is empty", () => {
    expect(validarCssPersonalizado("  \n ")).toEqual({
      css: null,
      erro: null,
      regras: 0,
      declaracoes: 0,
    });
  });

  it.each([
    ["regra de tipo que alcança todo o documento", "body { color: red; }"],
    ["seletor universal", "* { color: red; }"],
    ["atributo que poderia selecionar credenciais", '[type="password"] { color: red; }'],
    ["posição que poderia sobrepor a interface", ".button { position: fixed; }"],
    ["propriedade que oculta controles", ".button { display: none; }"],
    ["diretiva e carregamento remoto", '@import url("https://example.invalid/a.css");'],
    ["URL remota", ".logo { color: url(https://example.invalid/a); }"],
    ["script dentro da tag de estilo", ".x { color: red; }</style><script>alert(1)</script>"],
    ["escape CSS", String.raw`.x\3a hover { color: red; }`],
    ["important que furaria a cascata", ".x { color: red !important; }"],
    ["at-rule aninhada", ".x { @media (min-width: 1px) { color: red; } }"],
    ["comentário", ".x { color: red; /* note */ }"],

    ["comentário dentro do valor", ".x { color: red /* url(x) */; }"],
    ["comentário dentro do seletor", ".x /* y */ { color: red; }"],

    ["src() sem esquema", '.a { color: src("//evil.example/x"); }'],
    ["src() numa sombra", '.a { box-shadow: 0 0 0 1px src("//evil.example/x"); }'],
    ["paint()", ".a { color: paint(x); }"],
    ["-moz-element()", ".a { color: -moz-element(#x); }"],
    ["image()", '.a { color: image("x"); }'],
    ["cross-fade()", ".a { color: cross-fade(a, b); }"],
    ["element()", ".a { color: element(x); }"],
    ["função com espaço antes do parêntese", '.a { color: src ("//evil"); }'],
  ])("refuses %s by default", (caseValue, css) => {
    expect(validarCssPersonalizado(css).css).toBeNull();
    expect(validarCssPersonalizado(css).erro).toBeTruthy();
  });

  it("accepts color and calculation functions, including nested ones", () => {
    const result = validarCssPersonalizado(
      ".a { color: rgb(1, 2, 3); border-radius: calc(var(--radius) + (2px + 2px)); font-size: clamp(12px, 2vw, 16px); }",
    );
    expect(result.erro).toBeNull();
    expect(result.declaracoes).toBe(3);
  });

  it("the list of properties only grows after reviewing against <image> and <url>", () => {
    const LIST_REVISED = [
      "background-color", "border-bottom-color", "border-bottom-left-radius",
      "border-bottom-right-radius", "border-color", "border-left-color", "border-radius",
      "border-right-color", "border-style", "border-top-color", "border-top-left-radius",
      "border-top-right-radius", "border-width", "box-shadow", "color", "font-family",
      "font-size", "font-style", "font-weight", "letter-spacing", "line-height",
      "outline-color", "outline-style", "outline-width", "text-align", "text-decoration",
      "text-decoration-color", "text-decoration-line", "text-decoration-style",
      "text-transform", "text-underline-offset",
    ];
    expect([...PROPRIEDADES_VISUAIS].sort()).toEqual(LIST_REVISED);

    for (const withImage of [
      "background", "background-image", "border-image", "border-image-source", "list-style",
      "list-style-image", "cursor", "mask", "mask-image", "filter", "content", "clip-path",
      "shape-outside", "src",
    ]) {
      expect(PROPRIEDADES_VISUAIS.has(withImage), withImage).toBe(false);
    }
  });

  it("refuses empty selector, invalid syntax and leaves over 16 KB", () => {
    expect(validarCssPersonalizado(".x { color: red;").erro).toMatch(/The CSS has invalid syntax\./i);
    expect(validarCssPersonalizado(".x { color: red; }\nbody {color: blue}").css).toBeNull();
    expect(
      validarCssPersonalizado(`.x { color: ${"a".repeat(CSS_PERSONALIZADO_MAX_BYTES)}; }`).erro,
    ).toMatch(/16 KB/);
  });
});
