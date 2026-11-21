import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CI = readFileSync(".github/workflows/ci.yml", "utf-8");
const PKG = JSON.parse(readFileSync("package.json", "utf-8")) as { scripts: Record<string, string> };

function blocoDoJob(job: string): string {
  const inicio = CI.indexOf(`\n  ${job}:\n`);
  if (inicio < 0) throw new Error(`job ${job} não encontrado`);
  const resto = CI.slice(inicio + 1);
  const fim = resto.slice(1).search(/\n  [a-zA-Z0-9_-]+:\n/);
  return fim < 0 ? resto : resto.slice(0, fim + 1);
}

describe("as duas camadas da guarda de colisão rodam no CI", () => {
  const verify = blocoDoJob("verify-parte");

  it("controle positivo: o recorte pegou o job que roda a suíte", () => {
    expect(verify).toContain("pnpm");
    expect(verify.length).toBeGreaterThan(500);
  });

  it("o alias existe no package.json e aponta para o script", () => {
    // O elo que a minha sonda cega não atravessou: é ele que liga o nome usado
    // no workflow ao arquivo de verdade.
    expect(PKG.scripts["checar:colisao-de-migration"]).toMatch(/scripts\/checar-colisao-de-migration\.sh/);
  });

  it("camada 1: o verify invoca a guarda por QUALQUER um dos dois nomes", () => {
    const invoca =
      /pnpm checar:colisao-de-migration/.test(verify) ||
      /bash scripts\/checar-colisao-de-migration\.sh/.test(verify);
    expect(
      invoca,
      "nenhum passo do verify-parte chama a guarda de colisão, nem pelo alias nem pelo arquivo: a régua volta a ser só o gancho local, que fork nenhum roda",
    ).toBe(true);
  });

  it("camada 1 roda em pull_request — não pode ser desligada justamente onde serve", () => {
    const i = verify.search(/- name: Colisão de número de migration/);
    expect(i, "o passo da camada 1 sumiu ou foi renomeado").toBeGreaterThan(-1);
    const passo = verify.slice(i, i + 400);
    expect(passo.match(/^\s+if: (.*)$/m)?.[1]).toBe("matrix.parte == 1");
  });

  it("nenhum passo REPROVA com base no `gh api compare` — ele não enxerga migrations", () => {
    const passos = verify.split(/\n      - name: /).filter((p) => p.includes("compare/"));
    expect(passos.length, "controle: o passo que compara pela API sumiu").toBeGreaterThan(0);
    for (const passo of passos) {
      expect(passo, `um passo reprova a partir do compare: ${passo.split("\n")[0]}`).not.toMatch(
        /::error|exit 1\b/,
      );
    }
  });

  it("camada 2: a varredura da árvore roda FORA de pull_request", () => {
    const i = verify.search(/- name: A árvore da main tem NNNN ou timestamp repetido\?/);
    expect(i, "a varredura de duplicata na árvore saiu do verify").toBeGreaterThan(-1);
    const passo = verify.slice(i, i + 400);
    expect(
      passo.match(/^\s+if: (.*)$/m)?.[1],
      "em pull_request a camada 1 já mede; fora dele é a única que mede",
    ).toBe("matrix.parte == 1 && github.event_name != 'pull_request'");
  });
});
