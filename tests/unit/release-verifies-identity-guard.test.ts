import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

const ROOT = process.cwd();


const NAME_OF_AUTHOR_THAT_APP_WRITES = "deskcomm-release[bot]";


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

let repo = "";
let stub = "";
let counter = 0;

function git(args: string[], opts: { autor?: string } = {}): string {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  if (opts.autor) {
    const email = `${opts.autor.replace(/[^\w.@+-]/g, ".")}@exemplo.test`;
    Object.assign(env, {
      GIT_AUTHOR_NAME: opts.autor,
      GIT_COMMITTER_NAME: opts.autor,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_EMAIL: email,
    });
  }
  return execFileSync("git", args, { cwd: repo, encoding: "utf8", env }).trim();
}

function buildStub(dir: string) {
  const path = join(dir, "gh");
  writeFileSync(
    path,
    [
      '#!/usr/bin/env bash',
      '[ -n "${GH_FALHA}" ] && exit 1',
      '[ -n "${GH_RESPOSTA}" ] && printf \'%s\\n\' "${GH_RESPOSTA}"',
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
}

function fragment(name: string, impacto = "nada_mudou") {
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(
    join(repo, ".changes", name),
    `---\nimpacto: ${impacto}\nsecao: corrigido\ntitulo: ${name}\n---\n\ncorpo.\n`,
  );
}

function commit(message: string, author = "Alguém do time"): string {
  git(["add", "-A"]);
  git(["commit", "-q", "-m", message], { autor: author });
  return git(["rev-parse", "HEAD"]);
}

function newRepo() {
  if (repo) rmSync(repo, { recursive: true, force: true });
  repo = mkdtempSync(join(tmpdir(), "guarda-identidade-"));
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Alguém do time"]);
  git(["config", "user.email", "alguem@exemplo.test"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["config", "diff.renames", "false"]);
  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n");
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(join(repo, ".changes/.gitkeep"), "");
  commit("chore: raiz");
}

function cutOfLie(nameDoBranch: string, author: string): string {
  fragment("a.md");
  fragment("b.md");
  const before = commit("feat: dois fragmentos declarados");

  git(["checkout", "-q", "-b", nameDoBranch, before]);
  rmSync(join(repo, ".changes/a.md"));
  rmSync(join(repo, ".changes/b.md"));
  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## [9.9.9] — a seção que autoriza a tag\n");
  commit("release(9.9.9): a versão montada a partir dos fragmentos", author);
  git(["checkout", "-q", "main"]);


  git(["merge", "-q", "--no-ff", "-m", `Merge pull request #9999 from ${nameDoBranch}`, nameDoBranch], { autor: author });
  return git(["rev-parse", "HEAD"]);
}

interface Result {
  status: number;
  decisao: string;
  saida: string;
}

function runStores(sha: string, answerOfApi: string, opts: { apiFalha?: boolean } = {}): Result {
  const original = bashOfStores();

  const script = original
    .replace(/^[ \t]*versao=\$\([^\n]*\)[ \t\r]*$/m, 'versao="999.999.999"')
    .replace(/HEAD\^2/g, `${sha}^2`)
    .replace(/HEAD\^/g, `${sha}^`)
    .replace(/\bHEAD\b/g, sha);

  expect(script, "a linha `versao=$(...)` não foi substituída — o script rodaria o cortar-release de verdade").not.toMatch(
    /cortar-release\.ts/,
  );

  const outputDoGithub = join(repo, `.github-output-${process.pid}-${counter++}`);
  writeFileSync(outputDoGithub, "");

  const env = {
    ...process.env,
    PATH: `${stub}:${process.env.PATH}`,
    GH_RESPOSTA: answerOfApi,
    GH_FALHA: opts.apiFalha ? "1" : "",
    GITHUB_OUTPUT: outputDoGithub,
    GITHUB_REPOSITORY: REPO_OF_TOP,
    GITHUB_SHA: sha,
    APP_SLUG: "deskcommcrm-release",
  };

  try {
    const output = execFileSync("bash", ["-c", script], {
      cwd: repo,
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }) as string;
    return { status: 0, decisao: /cortar=(\w+)/.exec(`${output}\n${readFileSync(outputDoGithub, "utf8")}`)?.[1] ?? "(nenhuma decisão)", saida: output };
  } catch (err) {
    const e = err as { stderr?: Buffer | string; stdout?: Buffer | string; status?: number };
    const detail = [
      `exit=${e.status ?? "?"}`,
      `stderr: ${String(e.stderr ?? "").trim() || "(vazio)"}`,
      `stdout: ${String(e.stdout ?? "").trim() || "(vazio)"}`,
      `GITHUB_OUTPUT: ${readFileSync(outputDoGithub, "utf8").trim() || "(vazio)"}`,
    ].join("\n");
    return { status: e.status ?? -1, decisao: "(recusou)", saida: detail };
  }
}

beforeEach(() => {
  newRepo();
  if (!stub) {
    stub = mkdtempSync(join(tmpdir(), "gh-de-mentira-"));
    buildStub(stub);
  }
});

afterAll(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (stub) rmSync(stub, { recursive: true, force: true });
});

describe("the custody confers IDENTITY by the PR of origin, not by the name of the author", () => {
  it("THE FORGE: name of the App's author in a PR from people REPROVES — and the old guard accepted", () => {
    const forged = cutOfLie("chore/limpeza-de-fragmentos", NAME_OF_AUTHOR_THAT_APP_WRITES);

    expect(git(["log", "-1", "--format=%an", forged])).toBe(NAME_OF_AUTHOR_THAT_APP_WRITES);
    expect(
      git(["log", "-1", "--format=%an", `${forged}^2`]),
      "a ponta do branch de release — o commit que a guarda antiga olhava",
    ).toBe(NAME_OF_AUTHOR_THAT_APP_WRITES);

    const r = runStores(forged, ANSWER_OF_PEOPLE);
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/não foi aberto pelo App da release/);

    expect(r.saida).toMatch(/deskcommopp4s-cmd/);
  });

  it("the author's name does not rule: PR of the App with the author's name ANY cuts (positive control)", () => {


    const legitimate = cutOfLie("release/9.9.9", "Fulano de Tal");
    expect(git(["log", "-1", "--format=%an", legitimate])).toBe("Fulano de Tal");
    const r = runStores(legitimate, ANSWER_APP);
    expect(r.status, `a guarda derrubou o passo: ${r.saida}`).toBe(0);
    expect(r.decisao).toBe("sim");
  });
});

describe("the alternative that the issue mentions: head `release/*` from the top repository", () => {
  it("PR opened by us, with head release/9.9.9 FROM THIS repository, cut", () => {
    const cut = cutOfLie("release/9.9.9", "Fulano de Tal");
    const r = runStores(cut, rowOfApi("deskcommopp4s-cmd", "User", "release/9.9.9", REPO_OF_TOP, 1112));
    expect(r.status, `a guarda derrubou o passo: ${r.saida}`).toBe(0);
    expect(r.decisao).toBe("sim");
  });

  it("the same head in a FORK doesn't cut it — the fork is not the top repository", () => {
    const cut = cutOfLie("release/9.9.9", NAME_OF_AUTHOR_THAT_APP_WRITES);
    const r = runStores(
      cut,
      rowOfApi("deskcommopp4s-cmd", "User", "release/9.9.9", "deskcommopp4s-cmd/deskcomm-fixes", 1112),
    );
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/deskcommopp4s-cmd/);
  });

  it("commit without any origin PR doesn't cut it, not even with the name of the App's author", () => {
    const cut = cutOfLie("chore/parece-release", NAME_OF_AUTHOR_THAT_APP_WRITES);
    const r = runStores(cut, "");
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/nenhum PR de origem/);
  });
});

describe("the edge of --diff-filter=D: renaming fragment is not consuming fragment", () => {
  it("RENAMED fragment does not count as removed, and the guard does not cut tag for this reason", () => {
    fragment("a.md");
    commit("feat: um fragmento declarado");
    git(["mv", ".changes/a.md", ".changes/za.md"]);
    const renamed = commit("chore: renomeia o fragmento para arrumar a ordem alfabética");

    const withoutFlag = git(["diff", "--diff-filter=D", "--name-only", `${renamed}^`, renamed, "--", ".changes/"]);
    const withFlag = git(["diff", "--find-renames", "--diff-filter=D", "--name-only", `${renamed}^`, renamed, "--", ".changes/"]);
    expect(withoutFlag, "sem --find-renames o git lista o caminho antigo: é o que a flag fecha").toContain(".changes/a.md");
    expect(withFlag, "com --find-renames o rename não é remoção").toBe("");



    const r = runStores(renamed, ANSWER_OF_PEOPLE);
    expect(r.status, `a guarda derrubou o passo: ${r.saida}`).toBe(0);
    expect(r.decisao).toBe("nao");
  });
});

describe("the API is only consulted when there is a deleted fragment", () => {
  it("common push (zero removed) with the API down DOES NOT paint the workflow red", () => {


    fragment("a.md");
    const common = commit("feat: um PR comum, com o seu fragmento");
    const r = runStores(common, "", { apiFalha: true });
    expect(r.status, `a guarda derrubou o passo: ${r.saida}`).toBe(0);
    expect(r.decisao).toBe("nao");
  });

  it("with the fragment deleted and the API down, the guard REFUSES (control: the failure still closes)", () => {
    const cut = cutOfLie("release/9.9.9", "Fulano de Tal");
    const r = runStores(cut, ANSWER_APP, { apiFalha: true });
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/não conseguiu perguntar à API/);
  });
});
