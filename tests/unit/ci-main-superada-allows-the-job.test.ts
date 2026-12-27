import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const ALVOS = [
  ["ci.yml", "verify-parte"],
  ["ci.yml", "invariants-majors"],
  ["e2e.yml", "e2e-parte"],
  ["perf.yml", "build-and-size"],
] as const;

function policy(file: string, job: string) {
  const yaml = readFileSync(`.github/workflows/${file}`, "utf8");
  const start = yaml.indexOf(`\n  ${job}:\n`);
  if (start < 0) throw new Error(`Job ausente: ${job}`);
  const rest = yaml.slice(start + 1);
  const end = rest.slice(1).search(/\n  [\w-]+:\n/);
  const block = end < 0 ? rest : rest.slice(0, end + 1);
  const group = block.match(/^ {6}group: (.+)$/m)?.[1];
  const cancels = block.match(/^ {6}cancel-in-progress: (.+)$/m)?.[1];
  const workflow = yaml.match(/^name: (.+)$/m)?.[1];
  if (!group || !cancels || !workflow) throw new Error(`Política ausente: ${job}`);
  return { grupo: group, cancela: cancels, workflow };
}

type Context = {
  evento: string;
  ref: string;
  workflow: string;
  head: string;
  tentativa: string;
  pr?: number;
  perna: string;
  imagem: string;
  arquitetura: string;
};



function interpolar(template: string, c: Context): string {
  return template.replace(/\$\{\{ (.+?) \}\}/g, (_, expression: string) => {
    const js = expression
      .replace(/github\.event\.pull_request\.number/g, "c.pr")
      .replace(/github\.event\.pull_request\.head\.sha/g, "c.head")
      .replace(/github\.sha\b/g, "c.head")
      .replace(/github\.run_attempt/g, "c.tentativa")
      .replace(/github\.event_name/g, "c.evento")
      .replace(/github\.workflow/g, "c.workflow")
      .replace(/github\.ref\b/g, "c.ref")
      .replace(/matrix\.(parte|pg)\b/g, "c.perna")
      .replace(/matrix\.name\b/g, "c.imagem")
      .replace(/matrix\.arch\b/g, "c.arquitetura")
      .replace(/==/g, "===")
      .replace(/!=/g, "!==");
    const format = (template: string, ...args: unknown[]) =>
      template.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]));
    return String(new Function("c", "format", `return (${js});`)(c, format));
  });
}

function context(workflow: string, changes: Partial<Context> = {}): Context {
  return {
    evento: "push",
    ref: "refs/heads/main",
    workflow,
    head: "novo",
    tentativa: "1",
    perna: "1",
    imagem: "deskcommcrm",
    arquitetura: "amd64",
    ...changes,
  };
}

describe.each(ALVOS)("%s::%s — outdated revision does not occupy the current job", (file, job) => {
  const p = policy(file, job);
  const group = (c: Context) => interpolar(p.grupo, c).toLowerCase();
  const cancels = (arriving: Context, previous: Context) =>
    group(arriving) === group(previous) && interpolar(p.cancela, arriving) === "true";
  const main = context(p.workflow);
  const pr = context(p.workflow, { evento: "pull_request", ref: "refs/pull/42/merge", pr: 42 });

  it("a first new attempt from main can replace the previous one in the same job", () => {
    const old = { ...main, head: "antigo" };
    expect(group(main)).toBe(group(old));
    expect(cancels(main, old)).toBe(true);
  });

  it("re-entry of the old main does not expel the new one; reruns from the same head share a group", () => {
    const old = { ...main, head: "antigo", tentativa: "2" };
    expect(group(old)).not.toBe(group(main));
    expect(cancels(old, main)).toBe(false);
    expect(group(old)).not.toBe(group({ ...main, tentativa: "2" }));
    expect(group(old)).toBe(group({ ...old, tentativa: "3" }));
    expect(group(old)).toContain("antigo");
  });

  it("PR maintains normal cancellation and protection against approval/rerun of the old head", () => {
    const old = { ...pr, head: "antigo" };
    expect(cancels(pr, old)).toBe(true);
    expect(group({ ...old, tentativa: "2" })).not.toBe(group(pr));
    expect(cancels({ ...old, tentativa: "2" }, pr)).toBe(false);
    expect(group({ ...old, tentativa: "2" })).not.toBe(group({ ...pr, tentativa: "2" }));
    expect(group({ ...pr, tentativa: "2" })).toBe(group({ ...pr, tentativa: "3" }));
  });

  it("sources, workflows, jobs and independent legs do not cancel each other", () => {
    expect(cancels({ ...pr, pr: 43, ref: "refs/pull/43/merge" }, pr)).toBe(false);
    expect(cancels(pr, context(p.workflow, { ref: "refs/heads/42" }))).toBe(false);
    expect(cancels({ ...main, workflow: `${p.workflow}-outro` }, main)).toBe(false);
    if (job !== "build-and-size") expect(cancels({ ...main, perna: "2" }, main)).toBe(false);
    for (const [otherFile, otherJob] of ALVOS) {
      if (otherFile === file && otherJob === job) continue;
      const other = policy(otherFile, otherJob);
      expect(group(main)).not.toBe(interpolar(other.grupo, context(other.workflow)).toLowerCase());
    }
    for (const publication of [
      "build-and-push",
      "juntar-manifestos",
      "imagem-do-app-sobe",
      "imagens-de-fundo-sobem",
    ]) {
      const other = policy("publish-image.yml", publication);
      expect(group(main)).not.toBe(interpolar(other.grupo, context(other.workflow)).toLowerCase());
    }
  });

  it("tags, dispatch and other branches never receive in-progress cancellation", () => {
    for (const change of [
      { ref: "refs/tags/v1.92.0" },
      { ref: "refs/heads/release/v1.92" },
      { evento: "workflow_dispatch" },
    ])
      expect(interpolar(p.cancela, context(p.workflow, change))).toBe("false");
    expect(group(context(p.workflow, { ref: "refs/tags/v1.92.0" }))).not.toBe(group(main));
    expect(group(context(p.workflow, { ref: "refs/tags/v1.93.0" }))).not.toBe(
      group(context(p.workflow, { ref: "refs/tags/v1.92.0" })),
    );
  });
});

it("verify executes your real assertion: cancelled/skipped/failure are not proof", () => {
  const rows = readFileSync(".github/workflows/ci.yml", "utf8").split("\n");
  const start = rows.indexOf("  verify:");
  const run = rows.findIndex((row, i) => i > start && /^ +run: \|$/.test(row));
  const first = rows[run + 1];
  if (start < 0 || run < 0 || !first) throw new Error("Agregador verify ausente.");
  const indent = first.length - first.trimStart().length;
  const body: string[] = [];
  for (const row of rows.slice(run + 1)) {
    if (row.trim() && row.length - row.trimStart().length < indent) break;
    body.push(row.slice(indent));
  }
  const script = body.join("\n");
  expect(script).toContain("needs.verify-parte.result");
  for (const result of ["success", "failure", "skipped", "cancelled"]) {
    const concrete = script.replace(/\$\{\{ needs\.verify-parte\.result \}\}/g, result);
    const child = spawnSync("bash", ["-e", "-c", concrete], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, NODE_ENV: "test" },
      timeout: 5000,
    });
    expect(child.error).toBeUndefined();
    expect(child.status === 0).toBe(result === "success");
  }
});
