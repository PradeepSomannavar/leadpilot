import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const DIRETORIOS = ["app", "lib", "components", "hooks", "tests", "scripts"];
const THIS_FILE = "tests/unit/teste-nao-fixa-fragmento-de-release.test.ts";
const QUOTE_FRAGMENT = /\.changes(?:\/|["'`]\s*,\s*["'`])[\w.-]+\.md\b/;

const ALLOWED: Record<string, string> = {
  "tests/unit/guarda-da-release-confere-identidade.test.ts":
    "cria e apaga fragmentos num repositório git TEMPORÁRIO (mkdtemp) para exercitar a guarda da release",
  "tests/unit/guarda-da-release-reconhece-o-corte.test.ts":
    "cria e apaga fragmentos num repositório git TEMPORÁRIO (mkdtemp) para exercitar o reconhecimento do corte",
  "tests/unit/pr-alcanca-o-e2e.test.ts":
    "o nome é só uma string numa lista de caminhos alterados, entrada da função pura que decide o e2e",
  "tests/unit/pr-mexe-na-imagem.test.ts":
    "o nome é só uma string numa lista de caminhos alterados, entrada da função pura que decide o build da imagem",
  "tests/unit/pr-mexe-no-piso-do-postgres.test.ts":
    "o nome é só uma string numa lista de caminhos alterados, entrada da função pura que decide a matriz do Postgres",
};

function* tests(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const pathLocal = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* tests(pathLocal);
    else if (/\.test\.tsx?$/.test(entry.name)) yield path.relative(ROOT, pathLocal).split(path.sep).join("/");
  }
}

const ALL = DIRETORIOS.filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => [
  ...tests(path.join(ROOT, d)),
]);
const THAT_CITAM = ALL.filter(
  (f) => f !== THIS_FILE && QUOTE_FRAGMENT.test(fs.readFileSync(path.join(ROOT, f), "utf-8")),
);

describe("test does not fix release fragment that the cut will consume", () => {
  it("the scan sees the suite (live probe)", () => {
    expect(ALL.length).toBeGreaterThan(100);
    expect(ALL).toContain(THIS_FILE);
  });

  it("the pattern recognizes shapes that have already failed a cut", () => {
    expect(QUOTE_FRAGMENT.test('path.resolve(__dirname, "../../.changes/desambigua.md")')).toBe(true);
    expect(QUOTE_FRAGMENT.test('join(raiz, ".changes", "x.md")')).toBe(true);
    expect(QUOTE_FRAGMENT.test("join(repo, `.changes/${nome}.md`)")).toBe(false);
    expect(QUOTE_FRAGMENT.test('join(repo, ".changes/.gitkeep")')).toBe(false);
  });

  it("no test outside the list cites a fragment by name", () => {
    const out = THAT_CITAM.filter((f) => !(f in ALLOWED));
    expect(
      out,
      "Estes testes citam um fragmento de .changes/ pelo nome. O corte de release apaga os " +
        "fragmentos, e o teste fica vermelho no PR de release. Tire a citação: a forma do " +
        "fragmento já é validada por fragmentos-de-release.test.ts. Se o teste só usa o nome " +
        "num repositório temporário ou como string inerte, ponha-o em PERMITIDOS com a razão:\n  " +
        out.join("\n  "),
    ).toEqual([]);
  });

  it("the list does not store dead entries", () => {
    expect(Object.keys(ALLOWED).filter((f) => !THAT_CITAM.includes(f))).toEqual([]);
  });

  it("every entry in the list explains why", () => {
    expect(Object.entries(ALLOWED).filter(([, reason]) => reason.trim().length < 20)).toEqual([]);
  });
});
