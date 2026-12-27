import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const CSS = fs.readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");


function bodyBlock(css: string, opens: number): string {
  let level = 0;
  for (let i = opens; i < css.length; i++) {
    if (css[i] === "{") level++;
    else if (css[i] === "}") {
      level--;
      if (level === 0) return css.slice(opens + 1, i);
    }
  }
  throw new Error("bloco @media sem fechamento em app/globals.css");
}


function blocksOfMovementReduzido(css: string): { inicio: number; fim: number; corpo: string }[] {
  const openings = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g)];
  return openings.map((m) => {
    const opens = (m.index ?? 0) + m[0].length - 1;
    const body = bodyBlock(css, opens);
    return { inicio: opens - m[0].length + 1, fim: opens + body.length + 2, corpo: body };
  });
}

type Rule = { seletor: string; corpo: string };


function rules(block: string): Rule[] {
  const withoutComment = block.replace(/\/\*[\s\S]*?\*\//g, "");
  const output: Rule[] = [];
  let i = 0;
  while (i < withoutComment.length) {
    const opens = withoutComment.indexOf("{", i);
    if (opens === -1) break;
    const closes = withoutComment.indexOf("}", opens);
    if (closes === -1) break;
    output.push({
      seletor: withoutComment.slice(i, opens).replace(/\s+/g, " ").trim(),
      corpo: withoutComment.slice(opens + 1, closes),
    });
    i = closes + 1;
  }
  return output;
}

const BLOCKS_REDUZIDOS = blocksOfMovementReduzido(CSS);
const RULES_REDUZIDAS = BLOCKS_REDUZIDOS.flatMap((block) => rules(block.corpo));


function ruleReduzida(selector: string): Rule | undefined {
  return RULES_REDUZIDAS.find((rule) =>
    rule.seletor
      .split(",")
      .map((part) => part.trim())
      .includes(selector),
  );
}

describe("the overlay that closes returns the click to the background in the same frame", () => {
  it.each(['.ds-painel[data-state="closed"]', '.ds-modal[data-state="closed"]'])(
    "%s does not animate under reduced motion (no animationend, no hold frame)",
    (selector) => {
      const rule = ruleReduzida(selector);
      expect(
        rule,
        `falta ${selector} dentro de @media (prefers-reduced-motion: reduce): sem isso a camada ` +
          "de 0.01ms sobrevive a um quadro segurando pointer-events: none no body",
      ).toBeDefined();
      expect(rule?.corpo).toMatch(/animation:\s*none\s*!important/);
    },
  );

  it("the moving product continues to animate the panel and modal output", () => {
    let outDoReduce = CSS;
    for (const block of [...BLOCKS_REDUZIDOS].reverse()) {
      outDoReduce = outDoReduce.slice(0, block.inicio) + outDoReduce.slice(block.fim);
    }

    expect(outDoReduce).toMatch(
      /\.ds-painel\[data-state="closed"\]\s*\{\s*animation:\s*ds-painel-sai\b/,
    );
    expect(outDoReduce).toMatch(/\.ds-modal\[data-state="closed"\]\s*\{\s*animation:\s*ds-modal-sai\b/);
  });

  it("the global shortcut of 0.01 ms continues to apply to the rest of the product", () => {
    const global = RULES_REDUZIDAS.find((rule) => rule.seletor.includes("*"));
    expect(global, "sumiu o bloco global de movimento reduzido").toBeDefined();
    expect(global?.corpo).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
  });
});
