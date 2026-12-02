import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../..");
const FOLDERS = ["app", "components"];


const ACCOUNT_WITH_FOOTER = /var\(--space-\d+\)/;
const READS_CONTRACT = /--rodape-ocupado/;

function files(dir: string): string[] {
  const achados: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) achados.push(...files(path));
    else if (/\.tsx?$/.test(entry)) achados.push(path);
  }
  return achados;
}


function alturasOfScreenFull(): { arquivo: string; expressao: string }[] {
  const achados: { arquivo: string; expressao: string }[] = [];
  for (const folder of FOLDERS) {
    for (const path of files(resolve(ROOT, folder))) {
      const source = readFileSync(path, "utf8");
      for (const start of [...source.matchAll(/calc\(100dvh/g)].map((m) => m.index!)) {
        let depth = 0;
        let end = start;
        for (let i = start + "calc".length; i < source.length; i++) {
          if (source[i] === "(") depth++;
          else if (source[i] === ")" && --depth === 0) {
            end = i + 1;
            break;
          }
        }
        expect(end, `calc( sem fechamento em ${relative(ROOT, path)}`).toBeGreaterThan(start);
        achados.push({ arquivo: relative(ROOT, path), expressao: source.slice(start, end) });
      }
    }
  }
  return achados;
}

describe("full screen height and footer reservation", () => {
  it("the scan finds something — otherwise it isn’t measuring anything", () => {


    expect(alturasOfScreenFull().length).toBeGreaterThan(0);
  });

  it("whoever discounts `var(--space-N)` also reads `--rodape-ocupado`", () => {
    const culpados = alturasOfScreenFull().filter(
      ({ expressao: expression }) => ACCOUNT_WITH_FOOTER.test(expression) && !READS_CONTRACT.test(expression),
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
