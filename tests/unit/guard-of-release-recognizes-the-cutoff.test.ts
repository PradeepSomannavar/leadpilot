import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = process.cwd();

const BOT = "deskcomm-release[bot]";


const LOGIN_DO_APP = "deskcommcrm-release[bot]";
const REPO_OF_TOP = "melgarafael/DeskcommCRM";


function rowOfApi(login: string, type: string, ref: string, repo: string, number: number): string {
  return [login, type, ref, repo, String(number)].join("\t");
}

const ANSWER_APP = rowOfApi(LOGIN_DO_APP, "Bot", "release/9.9.9", REPO_OF_TOP, 1160);
const ANSWER_OF_PEOPLE = rowOfApi(
  "deskcommopp4s-cmd",
  "User",
  "fix/EPIC-13-credencial-editavel",
  "deskcommopp4s-cmd/deskcomm-fixes",
  1112,
);


function bashOfStores(): string {
  const yml = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
  const start = yml.indexOf("Este push foi um corte de release?");
  expect(start, "o passo da guarda sumiu do release.yml").toBeGreaterThan(-1);
  const run = yml.indexOf("run: |", start);
  expect(run, "o passo da guarda não tem bloco run").toBeGreaterThan(-1);

  const rows = yml.slice(run + "run: |".length).split("\n").slice(1);
  const body: string[] = [];
  for (const l of rows) {

    if (l.trim() !== "" && !l.startsWith("          ")) break;
    body.push(l.slice(10));
  }
  return body.join("\n");
}

let repo: string;
let stub: string;

function buildStub(dir: string) {
  const path = join(dir, "gh");
  writeFileSync(
    path,
    ['#!/usr/bin/env bash', '[ -n "${GH_RESPOSTA}" ] && printf \'%s\\n\' "${GH_RESPOSTA}"', "exit 0", ""].join("\n"),
  );
  chmodSync(path, 0o755);
}

function git(args: string[], opts: { autor?: string } = {}): string {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (opts.autor) {
    Object.assign(env, {
      GIT_AUTHOR_NAME: opts.autor,
      GIT_COMMITTER_NAME: opts.autor,
      GIT_AUTHOR_EMAIL: `${opts.autor}@exemplo.test`,
      GIT_COMMITTER_EMAIL: `${opts.autor}@exemplo.test`,
    });
  }
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", env }).trim();
}

function fragment(name: string, impacto = "nada_mudou") {
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(
    join(repo, ".changes", name),
    `---\nimpacto: ${impacto}\nsecao: corrigido\ntitulo: ${name}\n---\n\ncorpo.\n`,
  );
}

function commit(message: string, author = "Alguém do time") {
  git(["add", "-A"]);
  git(["commit", "-q", "-m", message], { autor: author });
  return git(["rev-parse", "HEAD"]);
}

function decisionTo(sha: string, answerOfApi: string = ANSWER_APP): string {
  const original = bashOfStores();

  const script = original
    .replace(/^[ \t]*versao=\$\([^\n]*\)[ \t\r]*$/m, 'versao="999.999.999"')
    .replace(/HEAD\^2/g, `${sha}^2`)
    .replace(/HEAD\^/g, `${sha}^`)
    .replace(/\bHEAD\b/g, sha);


  expect(script, "a linha `versao=$(...)` não foi substituída — o script rodaria o cortar-release de verdade")
    .not.toMatch(/cortar-release\.ts/);

  const outputDoGithub = join(repo, `.github-output-${process.pid}`);
  writeFileSync(outputDoGithub, "");

  try {
    const output = execFileSync("bash", ["-c", script], {
      cwd: repo,
      encoding: "utf8",


      env: {
        ...process.env,
        PATH: `${stub}:${process.env.PATH}`,
        GH_RESPOSTA: answerOfApi,
        GITHUB_OUTPUT: outputDoGithub,
        GITHUB_REPOSITORY: REPO_OF_TOP,
        GITHUB_SHA: sha,
        APP_SLUG: "deskcommcrm-release",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const written = readFileSync(outputDoGithub, "utf8");
    return /cortar=(\w+)/.exec(`${written}\n${output}`)?.[1] ?? "(nenhuma decisão)";
  } catch (err) {
    const e = err as { stderr?: Buffer | string; stdout?: Buffer | string; status?: number };
    const detail = [
      `exit=${e.status ?? "?"}`,
      `stderr: ${String(e.stderr ?? "").trim() || "(vazio)"}`,
      `stdout: ${String(e.stdout ?? "").trim() || "(vazio)"}`,
    ].join("\n");
    throw new Error(`a guarda derrubou o passo para ${sha}\n${detail}`);
  }
}

function refusalTo(sha: string, answerOfApi: string = ANSWER_APP): { status: number; saida: string } {
  try {
    decisionTo(sha, answerOfApi);
  } catch (err) {
    const m = /exit=(\d+)/.exec(String((err as Error).message));
    return { status: Number(m?.[1] ?? -1), saida: String((err as Error).message) };
  }
  throw new Error(`a guarda NÃO recusou ${sha} — ela decidiu, quando devia ter derrubado o passo`);
}

let mergeOfReleaseWithRace = "";
let mergeOfPrCommon = "";
let commitOfFeature = "";

beforeAll(() => {
  stub = mkdtempSync(join(tmpdir(), "gh-de-mentira-"));
  buildStub(stub);
  repo = mkdtempSync(join(tmpdir(), "guarda-release-"));
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Alguém do time"]);
  git(["config", "user.email", "alguem@exemplo.test"]);
  git(["config", "commit.gpgsign", "false"]);

  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n");
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(join(repo, ".changes/.gitkeep"), "");
  commit("chore: raiz");


  fragment("a.md");
  fragment("b.md");
  const beforeDoCut = commit("feat: dois fragmentos");


  git(["checkout", "-q", "-b", "release/9.9.9", beforeDoCut]);
  rmSync(join(repo, ".changes/a.md"));
  rmSync(join(repo, ".changes/b.md"));
  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## [9.9.9]\n");
  const pontaOfRelease = commit("release(9.9.9): a versão montada a partir dos fragmentos", BOT);


  git(["checkout", "-q", "main"]);
  fragment("c.md");
  const prCompetitor = commit("feat: o PR que chegou no meio");
  git(["merge", "-q", "--no-ff", "-m", "Merge PR #460", prCompetitor]);
  mergeOfPrCommon = git(["rev-parse", "HEAD"]);


  git(["merge", "-q", "--no-ff", "-m", "Merge pull request #461 from release/9.9.9", pontaOfRelease]);
  mergeOfReleaseWithRace = git(["rev-parse", "HEAD"]);


  writeFileSync(join(repo, "README.md"), "nada a ver com release\n");
  commitOfFeature = commit("fix: coisa nenhuma");
});

afterAll(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (stub) rmSync(stub, { recursive: true, force: true });
});

describe("the guard recognizes the cut by its shape", () => {
  it("CUT the release merge that ran together with a common PR — the exact form of #472", () => {


    expect(decisionTo(mergeOfReleaseWithRace)).toBe("sim");
  });

  it("the directory is NOT empty in this merge — that's what fooled the old guard", () => {


    const remained = git([
      "ls-tree", "-r", "--name-only", mergeOfReleaseWithRace, "--", ".changes/",
    ])
      .split("\n")
      .filter((l) => l.endsWith(".md"));
    expect(remained).toEqual([".changes/c.md"]);
  });

  it("DOES NOT cut a common PR merge, which only adds a fragment", () => {
    expect(decisionTo(mergeOfPrCommon)).toBe("nao");
  });

  it("DO NOT cut a commit that doesn't even touch .changes/", () => {
    expect(decisionTo(commitOfFeature)).toBe("nao");
  });
});

describe("what LEFT of the release also decides — and it was a skeptic who thought this", () => {
  it("HIGH REFUSE when fragment remains that requires operator action", () => {
    git(["checkout", "-q", "main"]);
    fragment("e-obrigatorio.md", "exige_acao");
    const competitorThatBreaks = commit("feat: agora o Redis é obrigatório");
    git(["merge", "-q", "--no-ff", "-m", "Merge PR #999", competitorThatBreaks]);

    fragment("f.md");
    const before = commit("feat: mais um fragmento para a release consumir");
    git(["checkout", "-q", "-b", "release/8.8.8", before]);
    rmSync(join(repo, ".changes/f.md"));
    const ponta = commit("release(8.8.8): montada dos fragmentos", BOT);
    git(["checkout", "-q", "main"]);
    git(["merge", "-q", "--no-ff", "-m", "Merge pull request #1000 from release/8.8.8", ponta]);

    const r = refusalTo(git(["rev-parse", "HEAD"]));
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/exige_acao/);
    expect(r.saida).toMatch(/e-obrigatorio\.md/);
  });

  it("CUT when what remains is harmless (positive control)", () => {


    git(["checkout", "-q", "main"]);
    rmSync(join(repo, ".changes/e-obrigatorio.md"));
    commit("chore: some com o fragmento que exige ação");

    fragment("g.md", "capacidade_nova");
    fragment("h.md");
    const before = commit("feat: dois fragmentos, nenhum exige ação");
    git(["checkout", "-q", "-b", "release/7.7.7", before]);
    rmSync(join(repo, ".changes/g.md"));
    const ponta = commit("release(7.7.7): montada dos fragmentos", BOT);
    git(["checkout", "-q", "main"]);
    git(["merge", "-q", "--no-ff", "-m", "Merge pull request #1001 from release/7.7.7", ponta]);

    expect(decisionTo(git(["rev-parse", "HEAD"]))).toBe("sim");
  });
});

describe("the guard refuses LOUDLY, and not silently, whoever deletes a fragment other than the App", () => {
  it("deleting a fragment by hand, in a PR that is not from the App, takes the step down", () => {
    git(["checkout", "-q", "main"]);
    rmSync(join(repo, ".changes/c.md"));
    writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## [999.999.999]\n");
    const manual = commit("feat: parece uma release e não é", "Fulano de Tal");

    const r = refusalTo(manual, ANSWER_OF_PEOPLE);
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/não foi aberto pelo App da release/);

    expect(r.saida).toMatch(/deskcommopp4s-cmd/);

    expect(r.saida).not.toMatch(/Fulano de Tal/);
  });

  it("the same delete, with the App's origin PR, cuts (positive control)", () => {

    fragment("d.md");
    commit("feat: mais um fragmento");
    rmSync(join(repo, ".changes/d.md"));
    const legitimate = commit("release(999.999.999): montada dos fragmentos", BOT);

    expect(decisionTo(legitimate)).toBe("sim");
  });
});
