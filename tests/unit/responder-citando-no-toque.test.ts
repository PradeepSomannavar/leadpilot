import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const BOLHA = readFileSync("components/inbox/MessageBubble.tsx", "utf8");

describe("no celular o botão de responder aparece", () => {
  it("o padrão é VISÍVEL — esconder é a exceção", () => {
    expect(BOLHA).toMatch(/"opacity-100 \[@media\(hover:hover\)\]:opacity-0[ "]/);
  });

  it("só esconde onde EXISTE hover", () => {
    expect(BOLHA, "voltou a esconder sem perguntar pelo dispositivo").toMatch(
      /\[@media\(hover:hover\)\]:group-hover:opacity-100/,
    );
  });

  it("não usa breakpoint de LARGURA para decidir isso", () => {
    // `md:opacity-0` erraria o tablet com toque e o desktop estreito — e erraria
    // calado, que é o que torna esse tipo de bug caro.
    const trechos = [...BOLHA.matchAll(/(?:sm|md|lg|xl):opacity-0/g)];
    expect(trechos.map((m) => m[0]), "largura não responde 'tem hover?'").toEqual([]);
  });

  it("entrada e saída passam pelo MESMO gatilho, e ele segue a regra", () => {
    const comRegra = [...BOLHA.matchAll(/\[@media\(hover:hover\)\]:opacity-0/g)];
    expect(comRegra.length, "apareceu gatilho novo; confira se ele segue a regra").toBe(1);
    expect(BOLHA).toMatch(/\{temMenu && \(\s*<DropdownMenu>/);
    expect(BOLHA).toMatch(/const temMenu = Boolean\(onResponder \|\|/);
  });

  it("o teclado também alcança", () => {
    // Quem navega por Tab não tem hover nem toque. Sem isto o botão existe e é
    // inalcançável — que é a mesma falha, com outro público.
    expect(BOLHA).toMatch(/focus-visible:opacity-100/);
  });
});
