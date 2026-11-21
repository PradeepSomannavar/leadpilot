import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const BOT = "deskcomm-release[bot]";

/** O login com que a API apresenta o App — o e-mail do corte real confirma o slug. */
const LOGIN_DO_APP = "deskcommcrm-release[bot]";
const REPO_DE_CIMA = "melgarafael/DeskcommCRM";

/** Uma linha no formato que o `--jq` da guarda produz: cinco campos por TAB. */
function linhaDaApi(login: string, tipo: string, ref: string, repo: string, numero: number): string {
  return [login, tipo, ref, repo, String(numero)].join("\t");
}

const RESPOSTA_DO_APP = linhaDaApi(LOGIN_DO_APP, "Bot", "release/9.9.9", REPO_DE_CIMA, 1160);
const RESPOSTA_DE_GENTE = linhaDaApi(
  "deskcommopp4s-cmd",
  "User",
  "fix/EPIC-13-credencial-editavel",
  "deskcommopp4s-cmd/deskcomm-fixes",
  1112,
);

/** O bloco `run:` do passo que decide se este push foi um corte. */
function bashDaGuarda(): string {
  const yml = readFileSync(join(RAIZ, ".github/workflows/release.yml"), "utf8");
  const inicio = yml.indexOf("Este push foi um corte de release?");
  expect(inicio, "o passo da guarda sumiu do release.yml").toBeGreaterThan(-1);
  const run = yml.indexOf("run: |", inicio);
  expect(run, "o passo da guarda não tem bloco run").toBeGreaterThan(-1);

  const linhas = yml.slice(run + "run: |".length).split("\n").slice(1);
  const corpo: string[] = [];
  for (const l of linhas) {
    // O bloco acaba na primeira linha não-vazia com indentação menor que a dele.
    if (l.trim() !== "" && !l.startsWith("          ")) break;
    corpo.push(l.slice(10));
  }
  return corpo.join("\n");
}

let repo: string;
let stub: string;

function montarStub(dir: string) {
  const caminho = join(dir, "gh");
  writeFileSync(
    caminho,
    ['#!/usr/bin/env bash', '[ -n "${GH_RESPOSTA}" ] && printf \'%s\\n\' "${GH_RESPOSTA}"', "exit 0", ""].join("\n"),
  );
  chmodSync(caminho, 0o755);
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

function fragmento(nome: string, impacto = "nada_mudou") {
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(
    join(repo, ".changes", nome),
    `---\nimpacto: ${impacto}\nsecao: corrigido\ntitulo: ${nome}\n---\n\ncorpo.\n`,
  );
}

function commit(mensagem: string, autor = "Alguém do time") {
  git(["add", "-A"]);
  git(["commit", "-q", "-m", mensagem], { autor });
  return git(["rev-parse", "HEAD"]);
}

function decisaoPara(sha: string, respostaDaApi: string = RESPOSTA_DO_APP): string {
  const original = bashDaGuarda();

  const script = original
    .replace(/^[ \t]*versao=\$\([^\n]*\)[ \t\r]*$/m, 'versao="999.999.999"')
    .replace(/HEAD\^2/g, `${sha}^2`)
    .replace(/HEAD\^/g, `${sha}^`)
    .replace(/\bHEAD\b/g, sha);

  // A substituição que não acontece tem de gritar, não sumir.
  expect(script, "a linha `versao=$(...)` não foi substituída — o script rodaria o cortar-release de verdade")
    .not.toMatch(/cortar-release\.ts/);

  const saidaDoGithub = join(repo, `.github-output-${process.pid}`);
  writeFileSync(saidaDoGithub, "");

  try {
    const saida = execFileSync("bash", ["-c", script], {
      cwd: repo,
      encoding: "utf8",
      // `PATH` com o stub na frente é o que impede a pergunta à API de sair
      // para a rede; o resto é o ambiente que o passo do workflow tem.
      env: {
        ...process.env,
        PATH: `${stub}:${process.env.PATH}`,
        GH_RESPOSTA: respostaDaApi,
        GITHUB_OUTPUT: saidaDoGithub,
        GITHUB_REPOSITORY: REPO_DE_CIMA,
        GITHUB_SHA: sha,
        APP_SLUG: "deskcommcrm-release",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const escrito = readFileSync(saidaDoGithub, "utf8");
    return /cortar=(\w+)/.exec(`${escrito}\n${saida}`)?.[1] ?? "(nenhuma decisão)";
  } catch (err) {
    const e = err as { stderr?: Buffer | string; stdout?: Buffer | string; status?: number };
    const detalhe = [
      `exit=${e.status ?? "?"}`,
      `stderr: ${String(e.stderr ?? "").trim() || "(vazio)"}`,
      `stdout: ${String(e.stdout ?? "").trim() || "(vazio)"}`,
    ].join("\n");
    throw new Error(`a guarda derrubou o passo para ${sha}\n${detalhe}`);
  }
}

function recusaPara(sha: string, respostaDaApi: string = RESPOSTA_DO_APP): { status: number; saida: string } {
  try {
    decisaoPara(sha, respostaDaApi);
  } catch (err) {
    const m = /exit=(\d+)/.exec(String((err as Error).message));
    return { status: Number(m?.[1] ?? -1), saida: String((err as Error).message) };
  }
  throw new Error(`a guarda NÃO recusou ${sha} — ela decidiu, quando devia ter derrubado o passo`);
}

let mergeDaReleaseComCorrida = "";
let mergeDePrComum = "";
let commitDeFeature = "";

beforeAll(() => {
  stub = mkdtempSync(join(tmpdir(), "gh-de-mentira-"));
  montarStub(stub);
  repo = mkdtempSync(join(tmpdir(), "guarda-release-"));
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Alguém do time"]);
  git(["config", "user.email", "alguem@exemplo.test"]);
  git(["config", "commit.gpgsign", "false"]);

  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n");
  mkdirSync(join(repo, ".changes"), { recursive: true });
  writeFileSync(join(repo, ".changes/.gitkeep"), "");
  commit("chore: raiz");

  // ── Estado antes do corte: dois fragmentos declarados ────────────────────
  fragmento("a.md");
  fragmento("b.md");
  const antesDoCorte = commit("feat: dois fragmentos");

  // ── O branch de release: apaga o que consumiu, assinado pelo App ─────────
  git(["checkout", "-q", "-b", "release/9.9.9", antesDoCorte]);
  rmSync(join(repo, ".changes/a.md"));
  rmSync(join(repo, ".changes/b.md"));
  writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## [9.9.9]\n");
  const pontaDaRelease = commit("release(9.9.9): a versão montada a partir dos fragmentos", BOT);

  // ── A CORRIDA: um PR comum mergeia na main enquanto a release espera ─────
  git(["checkout", "-q", "main"]);
  fragmento("c.md");
  const prConcorrente = commit("feat: o PR que chegou no meio");
  git(["merge", "-q", "--no-ff", "-m", "Merge PR #460", prConcorrente]);
  mergeDePrComum = git(["rev-parse", "HEAD"]);

  // ── O merge da release, com o fragmento do concorrente ainda vivo ────────
  git(["merge", "-q", "--no-ff", "-m", "Merge pull request #461 from release/9.9.9", pontaDaRelease]);
  mergeDaReleaseComCorrida = git(["rev-parse", "HEAD"]);

  // ── Um commit qualquer de feature, que não encosta em .changes/ ──────────
  writeFileSync(join(repo, "README.md"), "nada a ver com release\n");
  commitDeFeature = commit("fix: coisa nenhuma");
});

afterAll(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
  if (stub) rmSync(stub, { recursive: true, force: true });
});

describe("a guarda reconhece o corte pela forma dele", () => {
  it("CORTA o merge de release que correu junto com um PR comum — a forma exata da #472", () => {
    // A guarda antiga via `depois=1` aqui (o fragmento do concorrente) e
    // desistia. É o caso que a v1.11.1 encontrou, e o único que muda.
    expect(decisaoPara(mergeDaReleaseComCorrida)).toBe("sim");
  });

  it("o diretório NÃO fica vazio nesse merge — é o que enganava a guarda antiga", () => {
    // Sem este caso, o anterior poderia estar passando por um cenário onde a
    // regra velha também funcionaria, e o teste não provaria nada.
    const sobraram = git([
      "ls-tree", "-r", "--name-only", mergeDaReleaseComCorrida, "--", ".changes/",
    ])
      .split("\n")
      .filter((l) => l.endsWith(".md"));
    expect(sobraram).toEqual([".changes/c.md"]);
  });

  it("NÃO corta um merge de PR comum, que só acrescenta fragmento", () => {
    expect(decisaoPara(mergeDePrComum)).toBe("nao");
  });

  it("NÃO corta um commit que nem toca em .changes/", () => {
    expect(decisaoPara(commitDeFeature)).toBe("nao");
  });
});

describe("o que SOBRA da release também decide — e foi um cético que achou isto", () => {
  it("RECUSA ALTO quando sobra fragmento que exige ação do operador", () => {
    git(["checkout", "-q", "main"]);
    fragmento("e-obrigatorio.md", "exige_acao");
    const concorrenteQueQuebra = commit("feat: agora o Redis é obrigatório");
    git(["merge", "-q", "--no-ff", "-m", "Merge PR #999", concorrenteQueQuebra]);

    fragmento("f.md");
    const antes = commit("feat: mais um fragmento para a release consumir");
    git(["checkout", "-q", "-b", "release/8.8.8", antes]);
    rmSync(join(repo, ".changes/f.md"));
    const ponta = commit("release(8.8.8): montada dos fragmentos", BOT);
    git(["checkout", "-q", "main"]);
    git(["merge", "-q", "--no-ff", "-m", "Merge pull request #1000 from release/8.8.8", ponta]);

    const r = recusaPara(git(["rev-parse", "HEAD"]));
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/exige_acao/);
    expect(r.saida).toMatch(/e-obrigatorio\.md/);
  });

  it("CORTA quando o que sobra é inofensivo (controle positivo)", () => {
    // Sem este caso, "recusa sempre que sobra alguma coisa" satisfaria o
    // anterior — e seria a guarda antiga de volta, com outro nome.
    git(["checkout", "-q", "main"]);
    rmSync(join(repo, ".changes/e-obrigatorio.md"));
    commit("chore: some com o fragmento que exige ação");

    fragmento("g.md", "capacidade_nova");
    fragmento("h.md");
    const antes = commit("feat: dois fragmentos, nenhum exige ação");
    git(["checkout", "-q", "-b", "release/7.7.7", antes]);
    rmSync(join(repo, ".changes/g.md"));
    const ponta = commit("release(7.7.7): montada dos fragmentos", BOT);
    git(["checkout", "-q", "main"]);
    git(["merge", "-q", "--no-ff", "-m", "Merge pull request #1001 from release/7.7.7", ponta]);

    expect(decisaoPara(git(["rev-parse", "HEAD"]))).toBe("sim");
  });
});

describe("a guarda recusa ALTO, e não em silêncio, quem apaga fragmento sem ser o App", () => {
  it("apagar fragmento à mão, num PR que não é do App, derruba o passo", () => {
    git(["checkout", "-q", "main"]);
    rmSync(join(repo, ".changes/c.md"));
    writeFileSync(join(repo, "CHANGELOG.md"), "# Changelog\n\n## [999.999.999]\n");
    const manual = commit("feat: parece uma release e não é", "Fulano de Tal");

    const r = recusaPara(manual, RESPOSTA_DE_GENTE);
    expect(r.status, "a guarda tem de sair com 1, e não morrer por outro motivo").toBe(1);
    expect(r.saida).toMatch(/não foi aberto pelo App da release/);
    // O dado de fora do git aparece na recusa…
    expect(r.saida).toMatch(/deskcommopp4s-cmd/);
    // …e o nome de autor não aparece em lugar nenhum dela.
    expect(r.saida).not.toMatch(/Fulano de Tal/);
  });

  it("o mesmo apagar, com o PR de origem do App, corta (controle positivo)", () => {
    // Sem este, "derruba sempre" satisfaria o caso acima.
    fragmento("d.md");
    commit("feat: mais um fragmento");
    rmSync(join(repo, ".changes/d.md"));
    const legitimo = commit("release(999.999.999): montada dos fragmentos", BOT);

    expect(decisaoPara(legitimo)).toBe("sim");
  });
});
