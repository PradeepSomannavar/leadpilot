import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const INVARIANTES = "loop/hooks/guard-invariants.sh";
const MIG_MAINTAINER = "loop/hooks/check-migration-triple.sh";
const MIG_CONTRIBUIDOR = ".agents/skills/deskcomm-contribuir/scripts/hooks/check-migration-triple.sh";
const PLAN_GUARD = "loop/hooks/validate-features.sh";
const POPULATION = "scripts/migration-populacao.sh";

const INV = "tests/invariants/congelado.test.ts";
const PLAN = "plan/features.json";
const MIG_MAIN = "supabase/migrations/20260102000000_0411_da_main.sql";
const FROZEN = 'import { it } from "vitest";\nit("o congelado vigia", () => {});\n';


const hasJq = (() => {
  try {
    execFileSync("jq", ["--version"]);
    return true;
  } catch {
    return false;
  }
})();

const ROOT = process.cwd();
const HOME_FIXTURE = mkdtempSync(join(tmpdir(), "hooks-374-"));
const GITCONFIG_EMPTY = join(HOME_FIXTURE, "gitconfig-vazio");
writeFileSync(GITCONFIG_EMPTY, "");
const ENV_BASE: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: GITCONFIG_EMPTY,
  GIT_CONFIG_SYSTEM: GITCONFIG_EMPTY,
  HOME: HOME_FIXTURE,
};

const dirCurrent: string[] = [];
afterEach(() => {
  while (dirCurrent.length > 0) rmSync(dirCurrent.pop()!, { recursive: true, force: true });
});

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: dir, env: ENV_BASE, encoding: "utf-8" }).trim();
}

type Output = { rc: number; saida: string };

function run(dir: string, hook: string, env: Record<string, string> = {}): Output {
  try {
    const output = execFileSync("bash", [join(ROOT, hook)], {
      cwd: dir,
      env: { ...ENV_BASE, ...env },
      encoding: "utf-8",
    });
    return { rc: 0, saida: output };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { rc: e.status ?? 1, saida: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

function fixture(): { dir: string; ponta: string; base: string } {
  const dir = mkdtempSync(join(tmpdir(), "hooks-374-fx-"));
  dirCurrent.push(dir);
  mkdirSync(join(dir, "tests/invariants"), { recursive: true });
  mkdirSync(join(dir, "plan"), { recursive: true });
  mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
  mkdirSync(join(dir, "scripts"), { recursive: true });
  copyFileSync(join(ROOT, POPULATION), join(dir, POPULATION));

  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Test");
  git(dir, "config", "user.email", "teste@exemplo.invalid");
  git(dir, "config", "commit.gpgsign", "false");

  writeFileSync(join(dir, INV), FROZEN);
  writeFileSync(join(dir, PLAN), '{"features":[{"id":"a","passes":1}]}\n');
  writeFileSync(join(dir, "supabase/migrations/20260101000000_0410_da_main.sql"), "select 1;\n");
  writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n");
  writeFileSync(join(dir, "supabase/migrations/MANIFEST.md"), "| 0410 |\n");
  writeFileSync(join(dir, "README.md"), "# repo\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const base = git(dir, "rev-parse", "HEAD");


  writeFileSync(join(dir, MIG_MAIN), "select 2;\n");
  writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n-- 0411\n");
  writeFileSync(join(dir, "supabase/migrations/MANIFEST.md"), "| 0410 |\n| 0411 |\n");
  writeFileSync(
    join(dir, INV),
    `${FROZEN}it("o que a main publicou depois", () => {});\n`,
  );
  writeFileSync(join(dir, PLAN), '{"features":[{"id":"a","passes":1},{"id":"b","passes":1}]}\n');
  writeFileSync(join(dir, "README.md"), "# repo\nlinha que a main acrescentou\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "a main avanca");
  const ponta = git(dir, "rev-parse", "HEAD");
  git(dir, "update-ref", "refs/remotes/origin/main", ponta);

  git(dir, "checkout", "-q", "-b", "trabalho", base);
  writeFileSync(join(dir, "meu-trabalho.txt"), "so o meu trabalho\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "meu commit proprio");
  return { dir, ponta, base };
}


function bringsAndRewrite(dir: string, path: string): void {
  git(dir, "checkout", "origin/main", "--", path);
  git(dir, "add", "--", path);
}


const has_MERGE_HEAD = (dir: string): boolean =>
  existsSync(join(dir, git(dir, "rev-parse", "--git-path", "MERGE_HEAD")));

function guardSaboutado(): string {
  const source = readFileSync(join(ROOT, INVARIANTES), "utf-8");
  const sabotado = source.replace(
    '  git rev-parse --quiet --verify "origin/main:$1" >/dev/null 2>&1',
    "  return 1",
  );
  expect(sabotado, "o marcador da sabotagem não foi encontrado no guard").not.toBe(source);
  const path = join(HOME_FIXTURE, "freeze-sabotado.sh");
  writeFileSync(path, sabotado);
  chmodSync(path, 0o755);
  return path;
}

function runSaboutado(dir: string, env: Record<string, string> = {}): Output {
  const hook = guardSaboutado();
  try {
    const output = execFileSync("bash", [hook], {
      cwd: dir,
      env: { ...ENV_BASE, ...env },
      encoding: "utf-8",
    });
    return { rc: 0, saida: output };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { rc: e.status ?? 1, saida: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

describe("hooks do not accuse MERGE from main (#374)", () => {
  it("(a) migration that main published, staged as A, is NOT authored by the committer", () => {
    const { dir } = fixture();
    bringsAndRewrite(dir, MIG_MAIN);



    expect(git(dir, "diff", "--cached", "--name-status", "--", MIG_MAIN)).toContain(`A\t${MIG_MAIN}`);
    expect(git(dir, "ls-tree", "--name-only", "HEAD", "--", MIG_MAIN)).toBe("");

    expect(run(dir, MIG_CONTRIBUIDOR).rc).toBe(0);
    expect(run(dir, MIG_MAINTAINER).rc).toBe(0);
  });

  it("(a) invariant that main rewrote PASS — freezing was retired", () => {
    const { dir } = fixture();
    bringsAndRewrite(dir, INV);

    expect(git(dir, "diff", "--cached", "--name-status", "--", INV)).toContain(`M\t${INV}`);

    expect(run(dir, INVARIANTES).rc).toBe(0);
  });

  it.skipIf(!hasJq)(
    "(a) plan/features.json that main published, in the path WITHOUT MERGE_HEAD, is also not accused",
    () => {
      const { dir, ponta } = fixture();
      bringsAndRewrite(dir, PLAN);



      expect(has_MERGE_HEAD(dir)).toBe(false);
      expect(git(dir, "diff", "--cached", "--name-status", "--", PLAN)).toContain(`M\t${PLAN}`);

      const sign: Record<string, string> = { [`GITHEAD_${ponta}`]: "origin/main" };
      expect(run(dir, PLAN_GUARD, { ...sign }).rc).toBe(0);



      expect(run(dir, PLAN_GUARD).rc).toBe(1);
    },
  );

  for (const route of ["GITHEAD_<ancestral> forjado", "MERGE_HEAD escrito à mão"]) {
    it.skipIf(!hasJq)(`(d) plan aimed at an ancestor of main with ${route} remains BARRED`, () => {
      const { dir, ponta, base } = fixture();
      git(dir, "checkout", "-q", "-b", "em-dia", ponta);
      git(dir, "checkout", base, "--", PLAN);
      git(dir, "add", "--", PLAN);


      expect(git(dir, "rev-parse", `:${PLAN}`)).toBe(git(dir, "rev-parse", `${base}:${PLAN}`));

      let env: Record<string, string> = {};
      if (route.startsWith("GITHEAD")) env = { [`GITHEAD_${base}`]: "origin/main" };
      else writeFileSync(join(dir, git(dir, "rev-parse", "--git-path", "MERGE_HEAD")), `${base}\n`);

      const r = run(dir, PLAN_GUARD, env);
      expect(r.rc, r.saida.slice(0, 400)).toBe(1);
    });
  }

  it("(a) SABOTAGE: with the deletion ruler turned off, case D turns GREEN — the hook measures the main", () => {
    const { dir } = fixture();
    git(dir, "rm", "-q", "--", INV);


    const good = run(dir, INVARIANTES);
    expect(good.rc, good.saida.slice(0, 400)).toBe(1);
    expect(good.saida).toContain(INV);



    const sabotado = runSaboutado(dir);
    expect(sabotado.rc, `a sabotagem não ficou verde: ${sabotado.saida.slice(0, 400)}`).toBe(0);
  });

  it("(b) the branch that CREATES migration with an already used sequence is BARRED in both guards", () => {
    const { dir } = fixture();
    writeFileSync(join(dir, "supabase/migrations/20260303000000_0410_copia_minha.sql"), "select 3;\n");
    writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n-- copia\n");
    writeFileSync(join(dir, "supabase/migrations/MANIFEST.md"), "| 0410 |\n| copia |\n");
    git(dir, "add", "-A");



    expect(git(dir, "diff", "--cached", "--name-status", "--", "supabase/migrations")).toContain(
      "0410_copia_minha.sql",
    );

    const contribuidor = run(dir, MIG_CONTRIBUIDOR);
    expect(contribuidor.rc, contribuidor.saida.slice(0, 400)).toBe(1);
    expect(contribuidor.saida).toContain("0410");

    const maintainer = run(dir, MIG_MAINTAINER);
    expect(maintainer.rc, maintainer.saida.slice(0, 400)).toBe(1);
    expect(maintainer.saida).toContain("0410");
  });

  it("(b) and a free number continues to pass — the guard did not become a blind block", () => {
    const { dir } = fixture();
    writeFileSync(join(dir, "supabase/migrations/20260303000000_0412_livre.sql"), "select 4;\n");
    writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n-- livre\n");
    writeFileSync(join(dir, "supabase/migrations/MANIFEST.md"), "| 0410 |\n| livre |\n");
    git(dir, "add", "-A");

    expect(run(dir, MIG_CONTRIBUIDOR).rc).toBe(0);
    expect(run(dir, MIG_MAINTAINER).rc).toBe(0);
  });

  it("(e) description in the .sql header passes WITHOUT touching the MANIFEST, in both guards", () => {
    const { dir } = fixture();
    const body = "select 5;\n".repeat(50_000);
    writeFileSync(
      join(dir, "supabase/migrations/20260303000000_0412_descrita.sql"),
      `-- manifest: a descrição mora no arquivo\n${body}`,
    );
    writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n-- descrita\n");
    git(dir, "add", "-A");
    expect(git(dir, "diff", "--cached", "--name-only")).not.toContain("MANIFEST.md");

    const contribuidor = run(dir, MIG_CONTRIBUIDOR);
    expect(contribuidor.rc, contribuidor.saida.slice(0, 400)).toBe(0);
    const maintainer = run(dir, MIG_MAINTAINER);
    expect(maintainer.rc, maintainer.saida.slice(0, 400)).toBe(0);
  });

  it("(e) migration without description anywhere follows BARRED in both guards", () => {
    const { dir } = fixture();
    writeFileSync(join(dir, "supabase/migrations/20260303000000_0412_muda.sql"), "-- manifest:\nselect 6;\n");
    writeFileSync(join(dir, "supabase/baseline.sql"), "-- baseline\n-- muda\n");
    git(dir, "add", "-A");

    for (const hook of [MIG_CONTRIBUIDOR, MIG_MAINTAINER]) {
      const r = run(dir, hook);
      expect(r.rc, `${hook}: ${r.saida.slice(0, 400)}`).toBe(1);
      expect(r.saida).toContain("sem descrição");
    }
  });

  it("(c) NEW invariant of the branch passes — the ratchet is not blocking everything", () => {
    const { dir } = fixture();
    writeFileSync(join(dir, "tests/invariants/novo-da-branch.test.ts"), FROZEN);
    git(dir, "add", "--", "tests/invariants/novo-da-branch.test.ts");
    expect(git(dir, "diff", "--cached", "--name-status", "--", "tests/invariants")).toContain(
      "A\ttests/invariants/novo-da-branch.test.ts",
    );

    expect(run(dir, INVARIANTES).rc).toBe(0);
  });

  it("(c) main invariant MODIFIED by the branch now PASSES (the freeze is gone)", () => {
    const { dir } = fixture();
    writeFileSync(
      join(dir, INV),
      'import { it } from "vitest";\nit("o congelado vigia qualquer coisa", () => {});\n',
    );
    git(dir, "add", "--", INV);
    expect(git(dir, "diff", "--cached", "--name-status", "--", INV)).toContain(`M\t${INV}`);

    const r = run(dir, INVARIANTES);
    expect(r.rc, r.saida.slice(0, 400)).toBe(0);
  });
});
