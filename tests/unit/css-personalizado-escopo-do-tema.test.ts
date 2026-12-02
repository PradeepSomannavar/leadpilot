import { afterEach, describe, expect, it } from "vitest";

import { validarCssPersonalizado } from "@/lib/branding/css-personalizado";


const BASE = ".cartao { color: rgb(0, 0, 0); }";

function buildDocument(sheet: string | null) {
  document.head.innerHTML = "";
  document.body.innerHTML = '<div class="cartao">campanha</div>';
  document.documentElement.removeAttribute("data-theme");
  const style = document.createElement("style");
  style.textContent = `${BASE}\n${sheet ?? ""}`;
  document.head.append(style);
  const card = document.querySelector(".cartao");
  if (!card) throw new Error("esperava o cartão no documento");
  return card;
}

function color(card: Element): string {
  return getComputedStyle(card).color;
}

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
});

describe("dark theme custom CSS is hidden in dark", () => {
  it("the rule of the dark wins in the dark and does NOT leak into the light", () => {
    const rule = validarCssPersonalizado(".cartao { color: rgb(255, 255, 255); }", "escuro");
    expect(rule.erro).toBeNull();

    const card = buildDocument(rule.css);


    expect(color(card)).toBe("rgb(0, 0, 0)");


    document.documentElement.setAttribute("data-theme", "dark");
    expect(color(card)).toBe("rgb(255, 255, 255)");
  });

  it("Without a declared scope, today's behavior continues: it applies to both topics", () => {
    const rule = validarCssPersonalizado(".cartao { color: rgb(1, 2, 3); }");
    expect(rule.erro).toBeNull();

    const card = buildDocument(rule.css);

    expect(color(card)).toBe("rgb(1, 2, 3)");
    document.documentElement.setAttribute("data-theme", "dark");
    expect(color(card)).toBe("rgb(1, 2, 3)");
  });

  it("the two leaves coexist: the dark one wins over the light one when the dark one is active", () => {
    const light = validarCssPersonalizado(".cartao { color: rgb(10, 20, 30); }");
    const dark = validarCssPersonalizado(".cartao { color: rgb(240, 240, 240); }", "escuro");
    expect(light.erro).toBeNull();
    expect(dark.erro).toBeNull();

    const card = buildDocument(`${light.css}\n${dark.css}`);

    expect(color(card)).toBe("rgb(10, 20, 30)");
    document.documentElement.setAttribute("data-theme", "dark");
    expect(color(card)).toBe("rgb(240, 240, 240)");
  });

  it("the dark scope follows the SAME validation rule as the light one", () => {


    expect(validarCssPersonalizado("div { color: #fff; }", "escuro").erro).not.toBeNull();
    expect(validarCssPersonalizado(".a { position: fixed; }", "escuro").erro).not.toBeNull();
    expect(validarCssPersonalizado(".a { color: #fff; }", "escuro").css).toContain(
      ':root:root[data-theme="dark"] .a',
    );
  });
});
