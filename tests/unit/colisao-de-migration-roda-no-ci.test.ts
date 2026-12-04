import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const CI = readFileSync(".github/workflows/ci.yml", "utf-8");
const PKG = JSON.parse(readFileSync("package.json", "utf-8")) as { scripts: Record<string, string> };

function blockDoJob(job: string): string {
  const start = CI.indexOf(`\n  ${job}:\n`);
  if (start < 0) throw new Error(`job ${job} não encontrado`);
  const rest = CI.slice(start + 1);
  const end = rest.slice(1).search(/\n  [a-zA-Z0-9_-]+:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

describe("both layers of collision guard run on the IC", () => {
  const verify = blockDoJob("verify-parte");

  it("positive control: the cut got the job that runs the suite", () => {
    expect(verify).toContain("pnpm");
    expect(verify.length).toBeGreaterThan(500);
  });

  it("the alias exists in package.json and points to the script", () => {


    expect(PKG.scripts["checar:colisao-de-migration"]).toMatch(/scripts\/checar-colisao-de-migration\.sh/);
  });

  it("layer 1: verify invokes the guard by ANY of the two names", () => {
    const invoca =
      /pnpm checar:colisao-de-migration/.test(verify) ||
      /bash scripts\/checar-colisao-de-migration\.sh/.test(verify);
    expect(
      invoca,
      "nenhum passo do verify-parte chama a guarda de colisão, nem pelo alias nem pelo arquivo: a régua volta a ser só o gancho local, que fork nenhum roda",
    ).toBe(true);
  });

  it("layer 1 runs on pull_request — it cannot be turned off precisely where it serves", () => {
    const i = verify.search(/- name: Colisão de número de migration/);
    expect(i, "o passo da camada 1 sumiu ou foi renomeado").toBeGreaterThan(-1);
    const step = verify.slice(i, i + 400);
    expect(step.match(/^\s+if: (.*)$/m)?.[1]).toBe("matrix.parte == 1");
  });

  it("no step FAILS based on `gh api compare` — it doesn't see migrations", () => {
    const steps = verify.split(/\n      - name: /).filter((p) => p.includes("compare/"));
    expect(steps.length, "controle: o passo que compara pela API sumiu").toBeGreaterThan(0);
    for (const step of steps) {
      expect(step, `um passo reprova a partir do compare: ${step.split("\n")[0]}`).not.toMatch(
        /::error|exit 1\b/,
      );
    }
  });

  it("layer 2: tree scan runs OUTSIDE of pull_request", () => {
    const i = verify.search(/- name: A árvore da main tem NNNN ou timestamp repetido\?/);
    expect(i, "a varredura de duplicata na árvore saiu do verify").toBeGreaterThan(-1);
    const step = verify.slice(i, i + 400);
    expect(
      step.match(/^\s+if: (.*)$/m)?.[1],
      "em pull_request a camada 1 já mede; fora dele é a única que mede",
    ).toBe("matrix.parte == 1 && github.event_name != 'pull_request'");
  });
});
