import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const TEMPLATE = ".env.hostgator.example";

/** Uma linha `CHAVE=valor`, ignorando comentário solto e linha vazia. */
const ATRIBUICAO = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** Valor entre aspas é lido inteiro pelo parser — `#` ali dentro é conteúdo. */
function citado(valor: string): boolean {
  const v = valor.trim();
  return v.length > 1 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'");
}

describe("template de produção × parser do kit", () => {
  it("nenhuma chave tem comentário na mesma linha do valor", () => {
    const texto = readFileSync(join(process.cwd(), TEMPLATE), "utf8");

    const ofensoras = texto
      .split("\n")
      .map((linha, i) => ({ linha, numero: i + 1 }))
      .filter(({ linha }) => {
        const m = ATRIBUICAO.exec(linha);
        if (!m) return false;
        const valor = m[2] ?? "";
        if (citado(valor)) return false;
        return /\s+#/.test(valor);
      })
      .map(({ linha, numero }) => `${TEMPLATE}:${numero}  ${linha.trim()}`);

    expect(
      ofensoras,
      `Comentário na mesma linha do valor. O parser do kit entrega o comentário DENTRO ` +
        `do valor (\`val="\${line#*=}"\` em hostgator-setup-kit/_common.sh), e quem segue a ` +
        `receita do README (copiar este arquivo + install.sh --yes) instala com o valor ` +
        `corrompido. Mova o comentário para a linha de cima:\n${ofensoras.join("\n")}`,
    ).toEqual([]);
  });
});
