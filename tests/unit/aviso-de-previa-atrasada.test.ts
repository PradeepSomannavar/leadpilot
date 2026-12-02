import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CI = readFileSync(".github/workflows/ci.yml", "utf8");


function step(name: string): string {
  const i = CI.indexOf(`      - name: ${name}`);
  if (i < 0) throw new Error(`passo ${name} não encontrado`);
  const rest = CI.slice(i + 1);
  const end = rest.search(/\n {6}- (name|uses):/);
  return end < 0 ? rest : rest.slice(0, end);
}

describe("delayed preview notice", () => {
  const block = step("A prévia deste PR mediu a main de agora?");

  it("measures the base of the previous OWN, not the branch", () => {


    expect(block).toMatch(/github\.event\.pull_request\.base\.sha/);
    expect(block).toMatch(/compare\/\$\{BASE\}\.\.\./);
  });

  it("warns about the crossing with the PR files, not due to the raw delay", () => {
    expect(block, "não lista os arquivos que a main mudou").toMatch(/\.files\[\]\?\.filename/);
    expect(block, "não lista os arquivos do PR").toMatch(/pulls\/\$\{PR\}\/files/);
    expect(block, "não cruza as duas listas").toMatch(/comm -12/);
    const notice = block.split("\n").find((l) => l.includes("::warning title="));
    expect(notice, "não há aviso nomeado para o cruzamento").toBeDefined();
    expect(notice!, "o aviso não carrega os números medidos").toMatch(/\$\{atraso\}[\s\S]*\$\{n\}|\$\{n\}[\s\S]*\$\{atraso\}/);
  });

  it("never reject PR — it's information, not gate", () => {
    const commands = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
    const exits = commands.filter((l) => /^exit\s+\d+/.test(l));
    expect(
      exits.filter((l) => l !== "exit 0"),
      "o passo passou a reprovar: um PR não pode ficar vermelho porque a main andou",
    ).toEqual([]);
    expect(block, "`set -e` faria uma falha de API derrubar o job").not.toMatch(/set -euo/);
  });

  it("declares comparison truncation instead of reading the blank as 'there was not'", () => {
    expect(block).toMatch(/NÃO MEDIDO/);
  });

  it("only runs in pull_request, and only once (part 1)", () => {
    expect(block).toMatch(/if: github\.event_name == 'pull_request' && matrix\.parte == 1/);
  });
});
