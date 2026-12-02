import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PATH = ".github/workflows/e2e.yml";
const workflow = readFileSync(join(ROOT, PATH), "utf8");


const GROUP = (() => {
  const m = workflow.match(/\n    concurrency:\n {6}group: (.*)\n/);
  return m?.[1] ?? "";
})();

const SEGMENT_REENTRADA =
  /\$\{\{ github\.event_name == 'pull_request' && github\.run_attempt != '1' && (.*?) \|\| '' \}\}/.exec(GROUP)?.[1] ?? "";


function bashStepOfHead(): string {
  const start = workflow.indexOf("name: O head deste run ainda é o head do PR?");
  expect(start, "o passo que confere o head sumiu do e2e.yml — o #2449 fica sem conserto").toBeGreaterThan(-1);
  const run = workflow.indexOf("run: |", start);
  expect(run, "o passo do head não tem bloco run:").toBeGreaterThan(-1);
  const rows = workflow.slice(run + "run: |".length).split("\n").slice(1);
  const body: string[] = [];
  for (const l of rows) {


    if (l.trim() !== "" && !l.startsWith("          ")) break;
    body.push(l.slice(10));
  }
  expect(body.join("\n"), "o bloco run: do passo do head veio vazio").toMatch(/GITHUB_OUTPUT/);
  return body.join("\n");
}

let stub: string;
function buildStub(dir: string) {
  const path = join(dir, "gh");
  writeFileSync(
    path,
    [
      "#!/usr/bin/env bash",
      'if [ "${GH_STUB_FALHA:-0}" = "1" ]; then echo "gh: erro simulado de API" >&2; exit 1; fi',
      'case "$*" in',
      "  *\"--jq .head.sha\"*) printf '%s\\n' \"${GH_HEAD_ATUAL}\" ;;",
      '  *) echo "gh stub: chamada inesperada: $*" >&2; exit 1 ;;',
      "esac",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
}

let githubOutput: string;

type Scenario = {
  evento?: string;
  headDoEvento?: string;
  headAtual?: string;
  falhaNaApi?: boolean;
};


function runStep(c: Scenario): { stdout: string; output: string } {
  writeFileSync(githubOutput, "");
  const env = {
    ...process.env,
    PATH: `${stub}:${process.env.PATH}`,
    GH_STUB_FALHA: c.falhaNaApi ? "1" : "0",
    GH_HEAD_ATUAL: c.headAtual ?? "",
    GITHUB_OUTPUT: githubOutput,
    GITHUB_EVENT_NAME: c.evento ?? "pull_request",
    GITHUB_REPOSITORY: "qualquer/repo",
    GH_TOKEN: "token-de-mentira",
    PR: "2437",
    HEAD_DO_EVENTO: c.headDoEvento ?? "8321bc06d",
  };
  try {
    const stdout = execFileSync("bash", ["-c", bashStepOfHead()], { encoding: "utf8", env });
    return { stdout, output: readFileSync(githubOutput, "utf8") };
  } catch (err) {


    const e = err as { status?: number; stderr?: string; stdout?: string };
    throw new Error(
      `o passo do head derrubou (exit=${e.status ?? "?"})\nstderr: ${e.stderr ?? "(vazio)"}\nstdout: ${e.stdout ?? "(vazio)"}`,
    );
  }
}

beforeAll(() => {
  stub = mkdtempSync(join(tmpdir(), "gh-head-velho-"));
  buildStub(stub);
  githubOutput = join(stub, "github-output");
});

afterAll(() => {
  if (stub) rmSync(stub, { recursive: true, force: true });
});

const KEY_EXPECTED =
  "${{ github.workflow }}-e2e-parte${{ matrix.parte }}-${{ github.event.pull_request.number || github.ref }}${{ github.event_name == 'pull_request' && github.run_attempt != '1' && format('-reentrada-{0}', github.event.pull_request.head.sha) || '' }}" +


  "${{ github.event_name == 'push' && github.ref == 'refs/heads/main' && github.run_attempt != '1' && format('-reentrada-{0}', github.sha) || '' }}";

describe("the competition key is by PR number — without the head SHA (#2449)", () => {
  it("the group exists and continues to nominate the PR — void guard", () => {
    expect(GROUP, "não achei a linha `group:` do job e2e-parte").not.toBe("");
    expect(GROUP).toContain("github.event.pull_request.number || github.ref");
    expect(SEGMENT_REENTRADA, "sumiu o segmento de reentrada da chave").not.toBe("");
  });

  it("the FIRST attempt has NO segment per SHA — the round won must continue to be canceled", () => {
    expect(GROUP, "o SHA do head voltou para a chave da primeira tentativa (#2449)").not.toMatch(
      /github\.run_attempt == '1'/,
    );
    expect(GROUP, "a chave carrega um format('-head-…') de novo").not.toMatch(/-head-/);
  });

  it("the key is the same form as ci.yml/perf.yml — PR in the group, SHA only on reentry (#1446)", () => {
    expect(GROUP).toBe(KEY_EXPECTED);
  });
});

describe("the initial step compares the event head with the current PR head and exits early", () => {
  it("is the FIRST step of e2e-reach — before checkout and the range question", () => {
    const startJob = workflow.indexOf("\n  e2e-alcance:\n");
    expect(startJob, "o job e2e-alcance sumiu do workflow").toBeGreaterThan(-1);
    const step = workflow.indexOf("name: O head deste run ainda é o head do PR?");
    expect(step, "o passo que confere o head não está no workflow").toBeGreaterThan(startJob);


    const checkout = workflow.indexOf("uses: actions/checkout@v7");
    expect(checkout, "o passo do head veio depois do checkout — deixou de ser o inicial").toBeGreaterThan(step);
    const range = workflow.indexOf("name: O PR alcança o que o e2e mede?");
    expect(range).toBeGreaterThan(step);
  });

  it("head OLD: delivers head_velho=yes and exits early (exit 0, without blocking the PR)", () => {

    const r = runStep({ headDoEvento: "ba6a71d70", headAtual: "8321bc06d" });
    expect(r.output).toContain("head_velho=sim");
    expect(r.stdout, "a saída não diz que o run está velho nem que ele sai cedo").toMatch(/head velho:.*sai cedo/);
    expect(r.stdout).not.toMatch(/segue sendo o head/);
  });

  it("head CURRENT: delivery head_velho=no and the run continues normally (control)", () => {


    const r = runStep({ headDoEvento: "8321bc06d", headAtual: "8321bc06d" });
    expect(r.output).toContain("head_velho=nao");
    expect(r.stdout).toMatch(/segue sendo o head/);
    expect(r.output).not.toContain("head_velho=sim");
  });

  it("push in main: there is no PR head, exits early without calling the API", () => {


    const r = runStep({ evento: "push", headAtual: "nao-deveria-ser-lido" });
    expect(r.output).toContain("head_velho=nao");
    expect(r.stdout).toMatch(/não há head de PR/);
  });

  it("API failure: DOES NOT declare the old run — without a response there is no way to confirm", () => {
    const r = runStep({ headDoEvento: "ba6a71d70", headAtual: "8321bc06d", falhaNaApi: true });
    expect(r.output).toContain("head_velho=nao");
    expect(r.stdout).toMatch(/não consegui ler o head atual/);
    expect(r.stdout).not.toMatch(/head velho:/);
  });

  it("API returning empty head.sha: continue, without declaring the old run", () => {
    const r = runStep({ headDoEvento: "ba6a71d70", headAtual: "" });
    expect(r.output).toContain("head_velho=nao");
    expect(r.stdout).toMatch(/devolveu head\.sha vazio/);
    expect(r.stdout).not.toMatch(/head velho:/);
  });
});

describe("the exit from the step arrives where it decides — without it, the step is decoration", () => {
  it("e2e-alcance publishes head_velho as output", () => {
    expect(workflow).toContain("head_velho: ${{ steps.head_velho.outputs.head_velho }}");
  });

  it("the parts only run with head_velho != 'yes' — this is the jump that removes the old run from the group queue", () => {
    expect(workflow).toMatch(
      /if: needs\.e2e-alcance\.outputs\.e2e == 'sim' && needs\.e2e-alcance\.outputs\.head_velho != 'sim'/,
    );
  });

  it("the aggregator REPROVES the old head run, with its own message (#2449)", () => {
    expect(workflow).toContain("HEAD_VELHO: ${{ needs.e2e-alcance.outputs.head_velho }}");

    const old = runAgregador({
      EVENTO: "pull_request",
      PORTAO: "success",
      ALCANCE: "sim",
      HEAD_VELHO: "sim",
      PARTES: "skipped",
    });
    expect(
      old.rc,
      `o agregador aceitou o run de head velho (rc=${old.rc}) — é o verde sem medição que o #2449 fecha. Saída: ${old.saida}`,
    ).not.toBe(0);
    expect(old.saida, "o agregador reprovou sem dizer POR QUE — o motivo tem de estar no log").toMatch(
      /head já superado|head superado/,
    );
    expect(old.saida, "a mensagem não diz que o check está num SHA que já não é o head").toMatch(
      /SHA que já não é o head/,
    );
  });

  it("positive control: the SAME aggregator script outputs 0 in the normal path", () => {


    expect(AGREGADOR, "o recorte do agregador veio vazio — o teste de cima passaria por vacuidade").toContain(
      "HEAD_VELHO",
    );
    const current = runAgregador({
      EVENTO: "pull_request",
      PORTAO: "success",
      ALCANCE: "sim",
      HEAD_VELHO: "nao",
      PARTES: "success",
    });
    expect(current.rc, `o agregador reprovou o run do head atual. Saída: ${current.saida}`).toBe(0);


    const notReaches = runAgregador({
      EVENTO: "pull_request",
      PORTAO: "success",
      ALCANCE: "nao",
      HEAD_VELHO: "nao",
      PARTES: "skipped",
    });
    expect(
      notReaches.rc,
      `o agregador passou a reprovar o pulo por alcance (e2e=nao), que é declarado. Saída: ${notReaches.saida}`,
    ).toBe(0);
  });
});


function scriptDoAgregador(): string {
  const rows = workflow.split("\n");
  const job = rows.findIndex((l) => l === "  e2e:");
  expect(job, "o job agregador `e2e` sumiu do workflow").toBeGreaterThan(-1);
  const run = rows.findIndex((l, i) => i > job && /^\s+run: \|$/.test(l));
  expect(run, "o agregador não tem bloco `run: |`").toBeGreaterThan(-1);
  const indent = (rows[run + 1] ?? "").match(/^\s*/)![0].length;
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
}

const AGREGADOR = scriptDoAgregador();

function runAgregador(env: Record<string, string>): { rc: number; saida: string } {
  const r = spawnSync("bash", ["-c", 'eval "$SCRIPT_DO_JOB"'], {
    encoding: "utf-8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: "/dev/null", SCRIPT_DO_JOB: AGREGADOR, ...env },
  });
  return { rc: r.status ?? -1, saida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
