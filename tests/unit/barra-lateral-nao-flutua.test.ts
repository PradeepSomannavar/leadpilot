import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const BARRA = readFileSync("components/shell/Sidebar.tsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");
const CASCA = readFileSync("app/app/_components/AppShell.tsx", "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/.*$/gm, "");

describe("a barra ocupa lugar, em vez de flutuar", () => {
  it("não é `fixed`", () => {
    // `fixed` é o que a tira do fluxo e obriga alguém a compensar por fora.
    expect(BARRA, "a barra voltou a flutuar").not.toMatch(/\bfixed\b/);
  });

  it("é `sticky` e ocupa a altura da tela", () => {
    // O efeito visual precisa continuar: a barra não rola com a página.
    expect(BARRA).toMatch(/\bsticky\b/);
    expect(BARRA, "a barra voltou a medir `100vh`").toMatch(/h-\[calc\(100dvh-var\(--faixas-de-cima,0px\)\)\]/);
    expect(BARRA, "`h-screen` não acompanha a barra do navegador móvel").not.toMatch(/h-screen/);
  });

  it("não encolhe", () => {
    // Item de flex encolhe por padrão. Uma barra de 60 espremida para caber é o
    // mesmo defeito por outro caminho.
    expect(BARRA).toMatch(/shrink-0/);
  });

  it("a casca NÃO compensa com margem", () => {
    // Esta é a asserção que importa: enquanto existir a segunda medida, existe
    // o dia em que ela discorda da primeira.
    const margens = [...CASCA.matchAll(/\bml-(?:16|60)\b/g)].map((m) => m[0]);
    expect(margens, "voltou a segunda medida da mesma coisa").toEqual([]);
  });
});
