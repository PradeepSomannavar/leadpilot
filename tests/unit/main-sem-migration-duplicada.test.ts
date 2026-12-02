import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";


const STEP = (() => {
  const rows = readFileSync(".github/workflows/ci.yml", "utf-8").split("\n");
  const i = rows.findIndex((l) => l.includes("A árvore da main tem NNNN ou timestamp repetido?"));
  if (i < 0) throw new Error("o passo saiu do ci.yml");
  const run = rows.findIndex((l, k) => k > i && /^\s+run: \|$/.test(l));
  const indent = (rows[run + 1] ?? "").match(/^\s*/)![0].length;
  const body: string[] = [];
  for (const l of rows.slice(run + 1)) {
    if (l.trim() && l.match(/^\s*/)![0].length < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
})();


const CREATED: string[] = [];
afterAll(() => {
  for (const dir of CREATED) rmSync(dir, { recursive: true, force: true });
});

function repo(howmany: number, extras: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "migr-"));
  CREATED.push(dir);
  mkdirSync(join(dir, "supabase/migrations"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  for (let n = 1; n <= howmany; n++) {
    const nnnn = String(n).padStart(4, "0");
    const ts = `202609${String(10 + (n % 20)).padStart(2, "0")}${String(100000 + n).slice(0, 6)}`;
    writeFileSync(join(dir, `supabase/migrations/${ts}_${nnnn}_x.sql`), "-- x\n");
  }
  for (const name of extras) writeFileSync(join(dir, `supabase/migrations/${name}`), "-- x\n");
  git("add", "-A");

  git("commit", "-qm", "base");
  return dir;
}

function wheel(dir: string): { code: number; saida: string } {
  try {
    const output = execFileSync("bash", ["-c", STEP], {
      cwd: dir,
      env: { ...process.env, GITHUB_EVENT_NAME: "push" },
      encoding: "utf-8",
      stdio: "pipe",
    });
    return { code: 0, saida: output };
  } catch (e) {
    const err = e as { status: number; stdout?: string; stderr?: string };
    return { code: err.status, saida: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

describe("main fails duplicate migration, even outside of pull_request", () => {
  it("healthy tree passes", () => {
    const r = wheel(repo(150));
    expect(r.saida).toContain("nenhum NNNN nem timestamp repetido");
    expect(r.code).toBe(0);
  });

  it("NNNN repeated fails, and the output NAMES the number and both files", () => {
    const r = wheel(repo(150, ["20260930120000_0042_veio_de_outro_pr.sql"]));
    expect(r.code).toBe(1);
    expect(r.saida).toContain("0042");
    expect(r.saida).toContain("veio_de_outro_pr");
    expect(r.saida, "sem o arquivo original nomeado, quem lê não sabe com o que colidiu").toMatch(
      /0042_x\.sql/,
    );
  });

  it("repeated timestamp fails — this is the identity Supabase uses", () => {
    const names = execFileSync("bash", ["-c", "ls supabase/migrations | head -1"], {
      cwd: repo(150),
      encoding: "utf-8",
    }).trim();
    const ts = names.slice(0, 14);
    const r = wheel(repo(150, [`${ts}_0999_outro_slug.sql`]));
    expect(r.code).toBe(1);
    expect(r.saida).toContain(ts);
  });

  it("almost empty tree FAIL as not measured — blunt probe is not approval", () => {
    const r = wheel(repo(3));
    expect(r.code, "3 migrations deveriam disparar o controle de vivacidade").toBe(2);
    expect(r.saida).toContain("não mediu nada");
  });
});
