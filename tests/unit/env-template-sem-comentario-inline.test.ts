import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const TEMPLATE = ".env.hostgator.example";


const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;


function cited(value: string): boolean {
  const v = value.trim();
  return v.length > 1 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'");
}

describe("production template × kit parser", () => {
  it("no key has a comment on the same line as the value", () => {
    const text = readFileSync(join(process.cwd(), TEMPLATE), "utf8");

    const ofensoras = text
      .split("\n")
      .map((row, i) => ({ linha: row, numero: i + 1 }))
      .filter(({ linha: row }) => {
        const m = ASSIGNMENT.exec(row);
        if (!m) return false;
        const value = m[2] ?? "";
        if (cited(value)) return false;
        return /\s+#/.test(value);
      })
      .map(({ linha: row, numero: number }) => `${TEMPLATE}:${number}  ${row.trim()}`);

    expect(
      ofensoras,
      `Comentário na mesma linha do valor. O parser do kit entrega o comentário DENTRO ` +
        `do valor (\`val="\${line#*=}"\` em hostgator-setup-kit/_common.sh), e quem segue a ` +
        `receita do README (copiar este arquivo + install.sh --yes) instala com o valor ` +
        `corrompido. Mova o comentário para a linha de cima:\n${ofensoras.join("\n")}`,
    ).toEqual([]);
  });
});
