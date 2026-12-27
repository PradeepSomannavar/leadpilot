import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), "utf8");

const workflow = read(".github/workflows/e2e.yml");
const gerador = read("scripts/generate-e2e-env.sh");
const spec = read("tests/e2e/vps-fresh-onboarding.spec.ts");


const ROWS = workflow.split("\n");
const COMMANDS = ROWS.filter((l) => !l.trim().startsWith("#")).map((l) => l.trim());

function indexOf(pred: (row: string) => boolean): number {
  return COMMANDS.findIndex(pred);
}


function constanteOfSpec(name: string): string {
  const m = spec.match(new RegExp(`const ${name} = "([^"]+)";`));
  expect(m, `a spec deixou de declarar ${name} — este guard virou peso morto`).toBeTruthy();
  return m![1]!;
}


function rowGerador(name: string): string {
  const body = gerador.slice(gerador.indexOf("<<EOF") + 5, gerador.indexOf("\nEOF"));
  const m = body.match(new RegExp(`^${name}=(.*)$`, "m"));
  expect(m, `${name} não está dentro do heredoc do .env.e2e — o job não a receberia`).toBeTruthy();
  return m![1]!;
}

describe("the CI creates the owner that the fresh install spec requires", () => {
  it("the spec even requires the owner of bootstrap (vacuity guard)", () => {


    expect(spec).toMatch(/scripts\/bootstrap-owner\.ts/);
    expect(constanteOfSpec("OWNER_EMAIL")).toContain("@");
    expect(constanteOfSpec("OWNER_PASSWORD").length).toBeGreaterThanOrEqual(12);
  });

  it("the workflow publishes the .env.e2e in the job — that's where the owner comes from", () => {
    expect(workflow).toMatch(/\.env\.e2e >> "\$GITHUB_ENV"/);
  });

  it("some workflow step creates the owner (bootstrap-owner.ts)", () => {
    const owner = indexOf((l) => l.includes("scripts/bootstrap-owner.ts"));
    expect(
      owner,
      "nenhum passo roda scripts/bootstrap-owner.ts: a parte 4 vai morrer no beforeAll da spec, " +
        "antes do primeiro teste, com 'nao achou o dono'",
    ).toBeGreaterThan(-1);
  });

  it("the owner's step applies to part 4 — the other three are already sown", () => {

    const i = ROWS.findIndex(
      (l) => l.includes("scripts/bootstrap-owner.ts") && !l.trim().startsWith("#"),
    );
    expect(i, "nenhum passo cria o dono — o caso acima já reprovou por este motivo").toBeGreaterThan(
      -1,
    );
    const stores = ROWS.slice(0, i)
      .reverse()
      .find((l) => /^\s*-?\s*if:/.test(l));
    expect(
      stores,
      "o passo do dono ficou sem `if:` — rodaria também nas partes 1 a 3, cujo banco tem os " +
        "donos semeados e NÃO tem o dono do bootstrap",
    ).toBeTruthy();
    expect(stores).toMatch(/matrix\.parte == 4/);
  });

  it("the owner is born BEFORE the suite runs — existing is not enough, it has to come before", () => {
    const owner = indexOf((l) => l.includes("scripts/bootstrap-owner.ts"));

    const suite = indexOf((l) => /playwright test/.test(l) && !/install/.test(l));
    expect(suite, "nenhum passo roda a suíte — o padrão envelheceu").toBeGreaterThan(-1);
    expect(owner, "nenhum passo cria o dono — não há o que ordenar").toBeGreaterThan(-1);
    expect(
      owner,
      "o dono é criado DEPOIS de a suíte rodar — a spec não espera a corrida",
    ).toBeLessThan(suite);
  });

  it("the owner's credentials have a single source, and it agrees with the spec", () => {
    for (const name of ["OWNER_EMAIL", "OWNER_PASSWORD"]) {
      expect(
        workflow,
        `${name} redigitado no workflow — a fonte única é o .env.e2e, que o job publica`,
      ).not.toMatch(new RegExp(`^\\s*-?\\s*${name}[:=]`, "m"));
      expect(
        rowGerador(name),
        `${name} diverge entre o gerador do .env.e2e e a spec — duas fontes que concordam por ` +
          "coincidência duram até a primeira divergência",
      ).toBe(constanteOfSpec(name));
    }
  });

  it("the .env.e2e that the generator writes survives the build's `source`", () => {
    const body = gerador.slice(gerador.indexOf("<<EOF") + 5, gerador.indexOf("\nEOF"));
    const values = body
      .split("\n")
      .filter((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
      .map((l) => l.slice(l.indexOf("=") + 1));
    expect(values.length, "o heredoc do .env.e2e sumiu — o padrão envelheceu").toBeGreaterThan(5);
    for (const value of values) {
      expect(
        value,
        "valor com espaço no .env.e2e: o `source` do build quebra e o `$GITHUB_ENV` " +
          "leva a aspa junto — use um token só",
      ).not.toMatch(/\s/);
    }

    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "env-e2e-"));
    const file = path.join(folder, ".env.e2e");
    fs.writeFileSync(file, body.replace(/\\`/g, "`"), "utf8");
    const r = spawnSync(
      "bash",
      [
        "-c",
        'set -a; . "$1"; set +a; printf "%s\\n" "$OWNER_EMAIL" "$OWNER_PASSWORD" "$OWNER_ORG_NAME"',
        "bash",
        file,
      ],
      { encoding: "utf8" },
    );
    expect(r.stderr, "o .env.e2e não carrega com `source` — é assim que o build lê").not.toMatch(
      /command not found/,
    );
    expect(r.status, `source falhou: ${r.stderr}`).toBe(0);
    expect(r.stdout.trim().split("\n")).toEqual([
      rowGerador("OWNER_EMAIL"),
      rowGerador("OWNER_PASSWORD"),
      rowGerador("OWNER_ORG_NAME"),
    ]);
  });

  it("heredoc comments don't expand anything — it is `<<EOF` without quotes", () => {
    const body = gerador.slice(gerador.indexOf("<<EOF") + 5, gerador.indexOf("\nEOF"));
    const comments = body.split("\n").filter((l) => l.trimStart().startsWith("#"));
    expect(comments.length, "nenhum comentário no heredoc — o padrão envelheceu").toBeGreaterThan(
      3,
    );
    for (const row of comments) {
      expect(
        row,
        "`$` ou crase crus em comentário dentro do heredoc: o shell expande isto ao escrever " +
          "o .env.e2e — escape (`\\$`, `\\``)",
      ).not.toMatch(/[^\\][$`]/);
    }
  });
});
