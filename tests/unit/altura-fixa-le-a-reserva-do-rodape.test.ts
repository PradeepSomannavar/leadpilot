import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = resolve(__dirname, "../..");
const PASTAS = ["app", "components"];

/** A marca de quem conta com o rodapé da casca: descontar altura em `var(--space-N)`. */
const CONTA_COM_O_RODAPE = /var\(--space-\d+\)/;
const LE_O_CONTRATO = /--rodape-ocupado/;

function arquivos(dir: string): string[] {
  const achados: string[] = [];
  for (const entrada of readdirSync(dir)) {
    const caminho = join(dir, entrada);
    if (statSync(caminho).isDirectory()) achados.push(...arquivos(caminho));
    else if (/\.tsx?$/.test(entrada)) achados.push(caminho);
  }
  return achados;
}

/** Cada `calc(100dvh…)` do repo, com o arquivo e a expressão inteira. */
function alturasDeTelaCheia(): { arquivo: string; expressao: string }[] {
  const achados: { arquivo: string; expressao: string }[] = [];
  for (const pasta of PASTAS) {
    for (const caminho of arquivos(resolve(RAIZ, pasta))) {
      const fonte = readFileSync(caminho, "utf8");
      for (const inicio of [...fonte.matchAll(/calc\(100dvh/g)].map((m) => m.index!)) {
        let profundidade = 0;
        let fim = inicio;
        for (let i = inicio + "calc".length; i < fonte.length; i++) {
          if (fonte[i] === "(") profundidade++;
          else if (fonte[i] === ")" && --profundidade === 0) {
            fim = i + 1;
            break;
          }
        }
        expect(fim, `calc( sem fechamento em ${relative(RAIZ, caminho)}`).toBeGreaterThan(inicio);
        achados.push({ arquivo: relative(RAIZ, caminho), expressao: fonte.slice(inicio, fim) });
      }
    }
  }
  return achados;
}

describe("altura de tela cheia e a reserva do rodapé", () => {
  it("a varredura acha alguma coisa — senão ela não está medindo nada", () => {
    // Uma sonda que deixou de casar devolve lista vazia, e lista vazia passa em
    // todo `every`. Este caso é o controle positivo do arquivo inteiro.
    expect(alturasDeTelaCheia().length).toBeGreaterThan(0);
  });

  it("quem desconta `var(--space-N)` também lê `--rodape-ocupado`", () => {
    const culpados = alturasDeTelaCheia().filter(
      ({ expressao }) => CONTA_COM_O_RODAPE.test(expressao) && !LE_O_CONTRATO.test(expressao),
    );
    expect(
      culpados,
      "esta expressão desconta o padding da casca como se ele fosse fixo, e ele não é " +
        "desde que o rodapé virou contrato. Espelhe o que a casca aplica — " +
        "`max(var(--space-N), var(--rodape-ocupado, 0px))` na parte de baixo — " +
        "em vez de multiplicar o espaçamento por dois:\n" +
        culpados.map((c) => `  ${c.arquivo}: ${c.expressao}`).join("\n"),
    ).toEqual([]);
  });
});
