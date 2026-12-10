import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const BAR = readFileSync("components/shell/Sidebar.tsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");
const CASCA = readFileSync("app/app/_components/AppShell.tsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

describe("the bar takes place, instead of floating", () => {
  it("it's not `fixed`", () => {

    expect(BAR, "a barra voltou a flutuar").not.toMatch(/\bfixed\b/);
  });

  it("is `sticky` and occupies the height of the screen", () => {

    expect(BAR).toMatch(/\bsticky\b/);
    expect(BAR, "a barra voltou a medir `100vh`").toMatch(/h-\[calc\(100dvh-var\(--faixas-de-cima,0px\)\)\]/);
    expect(BAR, "`h-screen` não acompanha a barra do navegador móvel").not.toMatch(/h-screen/);
  });

  it("does not shrink", () => {


    expect(BAR).toMatch(/shrink-0/);
  });

  it("the shell does NOT compensate with a margin", () => {


    const margens = [...CASCA.matchAll(/\bml-(?:16|60)\b/g)].map((m) => m[0]);
    expect(margens, "voltou a segunda medida da mesma coisa").toEqual([]);
  });
});
