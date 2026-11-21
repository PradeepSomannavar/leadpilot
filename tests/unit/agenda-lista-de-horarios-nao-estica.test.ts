import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

describe("a lista de horários rola em vez de esticar a janela", () => {
  const FONTE = fs.readFileSync(
    path.join(RAIZ, "components", "agenda", "PainelDeMarcacao.tsx"),
    "utf8",
  );

  /** A linha de classes da lista, achada pelo `data-testid` que a nomeia. */
  const classes = (() => {
    const i = FONTE.indexOf('data-testid="lista-de-horarios"');
    if (i < 0) return "";
    const trecho = FONTE.slice(i, i + 400);
    return /className=\{?"([^"]+)"/.exec(trecho)?.[1] ?? "";
  })();

  it("CONTROLE: as classes da lista foram encontradas", () => {
    expect(classes.length).toBeGreaterThan(10);
  });

  it("⛔ a lista tem TETO — sem ele o `overflow-y-auto` é enfeite", () => {
    expect(classes).toMatch(/max-h-/);
    expect(classes).toMatch(/overflow-y-auto/);
  });

  it("o teto vale só da coluna para cima — no celular quem rola é o diálogo", () => {
    expect(classes).toMatch(/lg:max-h-/);
  });

  it("o teto tem parte relativa à JANELA — senão volta a cortar em tela baixa", () => {
    // Um teto só em pixel, escolhido num monitor grande, corta em 1366×768 —
    // que é exatamente onde o defeito original apareceu.
    expect(classes).toMatch(/\d+vh/);
  });

  it("⛔ e tem parte em PIXEL — senão em tela alta o teto não é teto", () => {
    expect(classes).toMatch(/\d+px/);
  });
});
