import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

function read(file: string): string {
  return readFileSync(`.github/workflows/${file}`, "utf-8");
}



function blockDoJob(text: string, job: string): string {
  const start = text.indexOf(`\n  ${job}:\n`);
  if (start < 0) throw new Error(`job ${job} não encontrado`);
  const rest = text.slice(start + 1);
  const end = rest.slice(1).search(/\n  [a-zA-Z0-9_-]+:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

const PESADOS: Record<string, string[]> = {
  "ci.yml": ["verify-parte", "invariants-majors"],
  "e2e.yml": ["e2e-parte"],
  "perf.yml": ["build-and-size"],
  "publish-image.yml": ["build-and-push", "juntar-manifestos", "imagem-do-app-sobe", "imagens-de-fundo-sobem"],
};
const WITHOUT_GROUP: Record<string, string[]> = {
  "ci.yml": ["verify", "invariants", "invariants-alcance"],
  "e2e.yml": ["e2e", "e2e-alcance"],
  "publish-image.yml": ["imagens-ok", "promover-stable", "a-tag-veio-da-main"],
};

function jobsDoWorkflow(text: string): string[] {
  const brand = /^jobs:$/m.exec(text);
  if (!brand) throw new Error("bloco jobs: não encontrado");
  const names: string[] = [];
  for (const row of text.slice(brand.index + "jobs:".length).split("\n")) {


    if (row && !row.startsWith(" ") && !row.startsWith("#")) break;
    const job = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(row);
    const name = job?.[1];
    if (name) names.push(name);
  }
  return names;
}

describe("competition: only in heavy jobs", () => {
  it.each(Object.keys(PESADOS))("%s does not declare concurrency at the workflow level", (arq) => {
    expect(read(arq)).not.toMatch(/^concurrency:/m);
  });

  it.each(Object.entries(PESADOS).flatMap(([a, js]) => js.map((j) => [a, j])))(
    "%s::%s isolates PR/ref and cancels superseded revisions of PR/main",
    (arq, job) => {
      const block = blockDoJob(read(arq), job);
      expect(block).toMatch(/^ {4}concurrency:\n {6}group: .*github\.event\.pull_request\.number \|\| github\.ref/m);
      expect(block).toContain(
        "${{ github.event_name == 'pull_request' && github.run_attempt != '1' && format('-reentrada-{0}', github.event.pull_request.head.sha) || '' }}",
      );


      if (arq !== "publish-image.yml") {
        expect(block).toContain(
          "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt != '1' && format('-reentrada-{0}', github.sha) || '' }}",
        );
      }
      const cancels = block.match(/^ {6}cancel-in-progress: (.*)$/m)?.[1];
      expect(cancels).toBe(
        "${{ github.event_name == 'pull_request' || (github.event_name == 'push' && github.ref == 'refs/heads/main') }}",
      );
    },
  );



  it.each(Object.entries(WITHOUT_GROUP).flatMap(([a, js]) => js.map((j) => [a, j])))(
    "%s::%s does not belong to any group",
    (arq, job) => {
      expect(blockDoJob(read(arq), job)).not.toMatch(/^ {4}concurrency:/m);
    },
  );

  it.each(Object.keys(PESADOS))("%s: every job has a declared concurrency decision", (arq) => {
    const decididos = [...(PESADOS[arq] ?? []), ...(WITHOUT_GROUP[arq] ?? [])];
    const existing = jobsDoWorkflow(read(arq));

    expect(existing.filter((j) => !decididos.includes(j))).toEqual([]);


    expect(decididos.filter((j) => !existing.includes(j))).toEqual([]);


    expect((PESADOS[arq] ?? []).filter((j) => (WITHOUT_GROUP[arq] ?? []).includes(j))).toEqual([]);
  });
});
