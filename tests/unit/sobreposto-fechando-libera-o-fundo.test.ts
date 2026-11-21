import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const CSS = fs.readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

/** Texto entre a chave que abre em `abre` e a que a fecha (com aninhamento). */
function corpoDoBloco(css: string, abre: number): string {
  let nivel = 0;
  for (let i = abre; i < css.length; i++) {
    if (css[i] === "{") nivel++;
    else if (css[i] === "}") {
      nivel--;
      if (nivel === 0) return css.slice(abre + 1, i);
    }
  }
  throw new Error("bloco @media sem fechamento em app/globals.css");
}

/** Todo bloco `@media (prefers-reduced-motion: reduce)`, com onde começa/termina. */
function blocosDeMovimentoReduzido(css: string): { inicio: number; fim: number; corpo: string }[] {
  const aberturas = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g)];
  return aberturas.map((m) => {
    const abre = (m.index ?? 0) + m[0].length - 1;
    const corpo = corpoDoBloco(css, abre);
    return { inicio: abre - m[0].length + 1, fim: abre + corpo.length + 2, corpo };
  });
}

type Regra = { seletor: string; corpo: string };

/** Regras de um bloco (sem aninhamento): `seletor { corpo }`. */
function regras(bloco: string): Regra[] {
  const semComentario = bloco.replace(/\/\*[\s\S]*?\*\//g, "");
  const saida: Regra[] = [];
  let i = 0;
  while (i < semComentario.length) {
    const abre = semComentario.indexOf("{", i);
    if (abre === -1) break;
    const fecha = semComentario.indexOf("}", abre);
    if (fecha === -1) break;
    saida.push({
      seletor: semComentario.slice(i, abre).replace(/\s+/g, " ").trim(),
      corpo: semComentario.slice(abre + 1, fecha),
    });
    i = fecha + 1;
  }
  return saida;
}

const BLOCOS_REDUZIDOS = blocosDeMovimentoReduzido(CSS);
const REGRAS_REDUZIDAS = BLOCOS_REDUZIDOS.flatMap((bloco) => regras(bloco.corpo));

/** A regra, dentro de um bloco de movimento reduzido, que atende ao seletor. */
function regraReduzida(seletor: string): Regra | undefined {
  return REGRAS_REDUZIDAS.find((regra) =>
    regra.seletor
      .split(",")
      .map((parte) => parte.trim())
      .includes(seletor),
  );
}

describe("o sobreposto que fecha devolve o clique ao fundo no mesmo quadro", () => {
  it.each(['.ds-painel[data-state="closed"]', '.ds-modal[data-state="closed"]'])(
    "%s não anima sob movimento reduzido (sem animationend, sem quadro de espera)",
    (seletor) => {
      const regra = regraReduzida(seletor);
      expect(
        regra,
        `falta ${seletor} dentro de @media (prefers-reduced-motion: reduce): sem isso a camada ` +
          "de 0.01ms sobrevive a um quadro segurando pointer-events: none no body",
      ).toBeDefined();
      expect(regra?.corpo).toMatch(/animation:\s*none\s*!important/);
    },
  );

  it("o produto com movimento continua animando a saída de painel e de modal", () => {
    let foraDoReduce = CSS;
    for (const bloco of [...BLOCOS_REDUZIDOS].reverse()) {
      foraDoReduce = foraDoReduce.slice(0, bloco.inicio) + foraDoReduce.slice(bloco.fim);
    }

    expect(foraDoReduce).toMatch(
      /\.ds-painel\[data-state="closed"\]\s*\{\s*animation:\s*ds-painel-sai\b/,
    );
    expect(foraDoReduce).toMatch(/\.ds-modal\[data-state="closed"\]\s*\{\s*animation:\s*ds-modal-sai\b/);
  });

  it("o atalho global de 0.01ms continua valendo para o resto do produto", () => {
    const global = REGRAS_REDUZIDAS.find((regra) => regra.seletor.includes("*"));
    expect(global, "sumiu o bloco global de movimento reduzido").toBeDefined();
    expect(global?.corpo).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
  });
});
