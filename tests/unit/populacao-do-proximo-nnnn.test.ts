import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const LIBRARY = path.join(ROOT, "scripts/migration-populacao.sh");

const URL_PRODUCT = "https://github.com/melgarafael/DeskcommCRM.git";

const REPO_PRODUCT = "melgarafael/DeskcommCRM";

const CONSUMIDORES = [
  ".agents/skills/deskcomm-contribuir/scripts/pre-voo.sh",
  ".agents/skills/deskcomm-contribuir/scripts/hooks/check-migration-triple.sh",
  "loop/hooks/check-migration-triple.sh",
  "triagem/scripts/complemento.sh",
] as const;

let TMP: string;

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "teste@exemplo.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "teste@exemplo.invalid",
    },
  });
}

function write(dir: string, rel: string, body: string): void {
  const target = path.join(dir, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, body);
}

function commitar(dir: string, msg: string): void {
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--no-verify", "-m", msg);
}


function repoWithMigration(nnnn: string, ts = "20260901000000"): string {
  const dir = fs.mkdtempSync(path.join(TMP, "repo-"));
  git(dir, "init", "-q", "-b", "main");
  write(dir, `supabase/migrations/${ts}_${nnnn}_exemplo.sql`, "select 1;\n");
  commitar(dir, `migration ${nnnn}`);
  return dir;
}

function clonar(origin: string, nameDoProduct?: string): string {
  const dir = fs.mkdtempSync(path.join(TMP, "clone-"));
  execFileSync("git", ["clone", "-q", origin, dir], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
  });
  if (nameDoProduct) {
    git(dir, "remote", "add", nameDoProduct, URL_PRODUCT);
  }
  return dir;
}

function bashWithLibrary(
  dir: string,
  excerpt: string,
  extraEnv: Record<string, string> = {},
): { stdout: string; rc: number } {
  const script = `set -uo pipefail
cd ${JSON.stringify(dir)}
source ${JSON.stringify(LIBRARY)}
${excerpt}`;
  const r = execFileSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,

      PATH: "/usr/sbin:/usr/bin:/sbin:/bin",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { stdout: r, rc: 0 };
}

function bashCapturandoRc(
  dir: string,
  excerpt: string,
  extraEnv: Record<string, string> = {},
): { stdout: string; rc: number } {
  const script = `set -uo pipefail
cd ${JSON.stringify(dir)}
source ${JSON.stringify(LIBRARY)}
${excerpt}
printf '__rc=%s\\n' "$?"`;
  const out = execFileSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: "/usr/sbin:/usr/bin:/sbin:/bin",
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const m = out.match(/__rc=(\d+)/);
  return { stdout: out.replace(/__rc=\d+\n?$/, ""), rc: m ? Number(m[1]) : -1 };
}

beforeAll(() => {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), "populacao-nnnn-"));
  expect(fs.existsSync(LIBRARY), "scripts/migration-populacao.sh não existe").toBe(true);
});

afterAll(() => {
  if (TMP) fs.rmSync(TMP, { recursive: true, force: true });
});

describe("the population library exists and is consumed by all eight places", () => {
  it("the library declares where it draws the population from and what it does not cover", () => {
    const text = fs.readFileSync(LIBRARY, "utf8");


    expect(text).toContain("NÃO MEDIDO");
    expect(text).toContain("checar:colisao-de-migration");

    expect(text).toContain("pop_nnnn_de");
    expect(text).toMatch(/sed -nE 's\/\^\[0-9\]\{14\}_/);
  });

  it.each(CONSUMIDORES)("%s loads the library via the repo path", (c) => {
    const file = path.join(ROOT, c);
    expect(fs.existsSync(file), `${c} não existe`).toBe(true);
    const text = fs.readFileSync(file, "utf8");
    expect(text, `${c} não carrega scripts/migration-populacao.sh`).toMatch(
      /migration-populacao\.sh/,
    );
  });

  it("the .claude mirror of the skill is byte-identical to the .agents (own gate, but the list is one)", () => {
    for (const rel of [
      "scripts/pre-voo.sh",
      "scripts/hooks/check-migration-triple.sh",
    ]) {
      const source = fs.readFileSync(
        path.join(ROOT, ".agents/skills/deskcomm-contribuir", rel),
        "utf8",
      );
      const mirror = path.join(ROOT, ".claude/skills/deskcomm-contribuir", rel);
      if (!fs.existsSync(mirror)) continue;
      expect(fs.readFileSync(mirror, "utf8"), `espelho divergente: ${rel}`).toBe(source);
    }
  });
});

describe("the main measurement is that of the PRODUCT, with any remote name", () => {
  it("a clone whose remote is called `upstream` and points to the main measures the main of the main", () => {
    const main = repoWithMigration("0324");
    const clone = clonar(main);
    git(clone, "remote", "add", "upstream", main);
    git(
      clone,
      "config",
      "--file",
      path.join(clone, ".git/config"),
      "remote.produto.url",
      URL_PRODUCT,
    );

    const find = bashCapturandoRc(clone, "pop_main_do_produto").stdout.trim();
    expect(find, "nenhum remoto foi reconhecido como o do produto").toBe("produto/main");



    git(clone, "fetch", "-q", "upstream");
    const r = bashCapturandoRc(clone, 'git rev-parse --verify -q "upstream/main"');
    expect(r.rc, "a main do produto não é uma ref de verdade no clone").toBe(0);
  });

  it("OUT: the product main is not in the clone → 1 comes out, and the caller declares", () => {
    const fork = repoWithMigration("0323");
    const clone = clonar(fork);

    const r = bashCapturandoRc(clone, "pop_main_do_produto");
    expect(r.rc, "sem o principal, a função teria de inventar uma main").toBe(1);
    expect(r.stdout.trim()).toBe("");

    const withGitHub = clonar(fork);
    git(
      withGitHub,
      "config",
      "--file",
      path.join(withGitHub, ".git/config"),
      "remote.upstream.url",
      URL_PRODUCT,
    );
    const r2 = bashCapturandoRc(withGitHub, "pop_main_do_produto");
    expect(r2.stdout.trim(), "a main do produto não foi reconhecida pelo nome upstream").toBe(
      "upstream/main",
    );

    const r3 = bashCapturandoRc(withGitHub, "pop_repo_do_produto");
    expect(r3.stdout.trim()).toBe(REPO_PRODUCT);
  });

  it("the RAW URL decides: git's insteadOf doesn't swap main for a fork", () => {
    const fork = repoWithMigration("0323");
    const clone = clonar(fork);
    git(clone, "remote", "add", "upstream", fork);
    git(
      clone,
      "config",
      "--file",
      path.join(clone, ".git/config"),
      `url.${URL_PRODUCT}.insteadOf`,
      "https://github.com/webtecnica/DeskcommCRM.git",
    );
    git(
      clone,
      "config",
      "--file",
      path.join(clone, ".git/config"),
      "remote.fork.url",
      "https://github.com/webtecnica/DeskcommCRM.git",
    );


    git(
      clone,
      "config",
      "--file",
      path.join(clone, ".git/config"),
      "remote.produto.url",
      URL_PRODUCT,
    );
    const r = bashCapturandoRc(clone, "pop_repo_do_produto");
    expect(r.stdout.trim(), "a URL crua do fork não foi confundida com a do produto").toBe(
      REPO_PRODUCT,
    );

    const getUrl = execFileSync("git", ["-C", clone, "remote", "get-url", "fork"], {
      encoding: "utf8",
    }).trim();
    expect(getUrl, "o insteadOf parou de valer: o caso não mede o que diz medir").toContain(
      "melgarafael/DeskcommCRM",
    );


    expect(bashCapturandoRc(clone, "pop_main_do_produto").stdout.trim()).toBe("produto/main");
  });
});

describe("population includes REMOTE branches, and leaves out PR copies", () => {
  it("NNNN that only exists in a REMOTE branch enters the account", () => {
    const main = repoWithMigration("0324");
    const clone = clonar(main);
    git(clone, "checkout", "-q", "-b", "colega");
    write(clone, "supabase/migrations/20260902000000_0400_do_colega.sql", "select 1;\n");
    commitar(clone, "colega");
    git(clone, "checkout", "-q", "main");
    git(clone, "update-ref", "refs/remotes/origin/colega", "refs/heads/colega");

    git(clone, "update-ref", "refs/remotes/origin/pr/965", "refs/heads/colega");


    const old = execFileSync("git", ["-C", clone, "branch", "--format=%(refname:short)"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((l) => l.startsWith("refs/remotes/")).length;
    expect(old, "a premissa do caso mudou: `git branch` passou a ver refs/remotes").toBe(0);

    const remotas = bashWithLibrary(
      clone,
      'pop_refs_de_outrem "" | grep -c "^refs/remotes/" || true',
    ).stdout.trim();
    expect(Number(remotas), "a branch remota não entrou na população").toBeGreaterThan(0);

    expect(
      bashWithLibrary(clone, 'pop_refs_de_outrem "" | grep -c "origin/pr/965" || true').stdout.trim(),
    ).toBe("0");
  });

  it("the copy in refs/remotes/*/pr/N DOES NOT enter: it survives the closing of the PR", () => {
    const main = repoWithMigration("0324");
    const clone = clonar(main);


    git(clone, "checkout", "-q", "-b", "velho");
    write(clone, "supabase/migrations/20260902000000_0401_de_pr_fechado.sql", "select 1;\n");
    commitar(clone, "pr que ja fechou");
    git(clone, "checkout", "-q", "main");
    git(clone, "update-ref", "refs/remotes/origin/pr/900", "refs/heads/velho");


    git(clone, "update-ref", "refs/remotes/pr/901", "refs/heads/velho");
    const r = bashWithLibrary(
      clone,
      'pop_refs_de_outrem "" | grep -cE "pr/90[01]" || true',
    ).stdout.trim();
    expect(r).toBe("0");
  });

  it("the ref that resolves to the HEAD (the PR of whoever runs it) does not become 'who has the number'", () => {
    const main = repoWithMigration("0324");
    const clone = clonar(main);
    git(clone, "checkout", "-q", "-b", "fix/minha");
    git(clone, "update-ref", "refs/heads/outra", "HEAD");

    const r = bashWithLibrary(clone, 'pop_refs_de_outrem "" || true').stdout;
    expect(r, "a própria branch entrou na população").not.toContain("refs/heads/outra");
  });

  it("NNNN of a REMOTE branch enters the ceiling that the population returns", () => {
    const main = repoWithMigration("0324");
    const clone = clonar(main);

    git(clone, "checkout", "-q", "-b", "colega");
    write(clone, "supabase/migrations/20260902000000_0400_do_colega.sql", "select 1;\n");
    commitar(clone, "colega traz o 0400");
    git(clone, "checkout", "-q", "main");
    git(clone, "update-ref", "refs/remotes/origin/colega", "refs/heads/colega");

    const r = bashWithLibrary(
      clone,
      'pop_migrations $(pop_refs_de_outrem "") | pop_teto_da_populacao',
    );
    expect(r.stdout.trim(), "o 0400 da branch remota não levantou o teto").toBe("0400");
  });
});

describe("NNNN comes from the canonical name, not the slug nor the folder", () => {
  it("4-digit number in SLUG does not become NNNN", () => {


    const r = bashWithLibrary(
      ROOT,
      `printf '%s\\n' 20260902000000_0326_relatorio_2024_anual.sql 20260903000000_0327_corrige_0241_lembrete.sql | pop_nnnn_de | sort -n | tail -1`,
    );
    expect(r.stdout.trim(), "o teto saiu do slug, não do nome canônico").toBe("0327");
  });

  it("the real duplicate is still visible (the greedy `sed` missed it)", () => {
    const names =
      "20260902000000_0326_relatorio_2024_anual.sql\n" +
      "20260905000000_0326_outro_2024.sql\n" +
      "20260903000000_0327_corrige_0241_lembrete.sql";
    const anchored = bashWithLibrary(
      ROOT,
      `printf '%b' ${JSON.stringify(names)} | pop_nnnn_de | sort | uniq -d`,
    ).stdout.trim();
    const guloso = bashWithLibrary(
      ROOT,
      `printf '%b' ${JSON.stringify(names)} | sed -E 's/.*_([0-9]{4})_.*/\\1/' | sort | uniq -d`,
    ).stdout.trim();
    expect(anchored, "a âncora perdeu a duplicata de 0326").toBe("0326");
    expect(guloso, "a variante gulosa devia perder a duplicata (a premissa do caso)").toBe("");
  });

  it("the COM folder path also extracts (the anchored `sed` alone does not extract anything)", () => {


    const withFolder = bashWithLibrary(
      ROOT,
      `printf '%s\\n' supabase/migrations/20260902000000_0326_x.sql | pop_nnnn_de`,
    ).stdout.trim();
    const withoutFolder = bashWithLibrary(
      ROOT,
      `printf '%s\\n' 20260902000000_0326_x.sql | pop_nnnn_de`,
    ).stdout.trim();
    expect(withoutFolder).toBe("0326");
    expect(withFolder, "caminho com pasta deixou de extrair").toBe("0326");
  });

  it("legacy name migration, without NNNN, is ignored (does not become a ceiling)", () => {
    const r = bashWithLibrary(
      ROOT,
      `printf '%s\\n' 00001_initial_schema.sql 20260902000000_0326_x.sql | pop_nnnn_de | sort -n | tail -1`,
    ).stdout.trim();
    expect(r).toBe("0326");
  });
});

describe("what is left out is declared, with the command that covers", () => {
  it("pop_aviso_populacao names the open PRs and the command that measures them", () => {
    const r = bashWithLibrary(ROOT, "pop_aviso_populacao origin/main");
    expect(r.stdout).toContain("PRs ABERTOS");
    expect(r.stdout).toContain("checar:colisao-de-migration");
  });

  it("without the product main, the warning says this instead of being silent", () => {
    const r = bashWithLibrary(ROOT, "pop_aviso_populacao");
    expect(r.stdout).toContain("NÃO MEDIDO");
    expect(r.stdout).toContain("melgarafael/DeskcommCRM");
  });

  it("the CI script (#1269) continues to be the one that measures open PRs, and declares its limit", () => {
    const ci = fs.readFileSync(path.join(ROOT, "scripts/checar-colisao-de-migration.sh"), "utf8");
    expect(ci, "o script de CI deixou de declarar a lista de PRs abertos").toContain(
      "--state open",
    );

    expect(ci).toMatch(/s\/\^\[0-9\]\{14\}_/);
  });
});

describe("the absence of the library degrades declared, never silent", () => {
  it("without the library, the caller loading it with `|| true` keeps the old population and SAYS", () => {
    const dir = fs.mkdtempSync(path.join(TMP, "sem-bib-"));
    git(dir, "init", "-q", "-b", "main");


    git(dir, "commit", "-q", "--allow-empty", "--no-verify", "-m", "vazio");
    const script = `set -uo pipefail
cd ${JSON.stringify(dir)}
source /caminho/que/nao/existe/migration-populacao.sh || true
if declare -F pop_main_do_produto >/dev/null; then echo TEM; else echo "pop_main_do_produto AUSENTE"; fi`;
    const out = execFileSync("bash", ["-c", script], { encoding: "utf8" });
    expect(out).toContain("pop_main_do_produto AUSENTE");
  });
});
