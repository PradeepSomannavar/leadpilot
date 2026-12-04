import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const MANIFEST = join(ROOT, "supabase", "migrations", "MANIFEST.md");


const EXTENSIONS = [".ts", ".tsx", ".sql", ".md", ".sh", ".yml", ".yaml", ".json"];

function manifest(): string {
  const dir = join(ROOT, "supabase", "migrations");
  const headers = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .flatMap((f) => readFileSync(join(dir, f), "utf8").match(/^-- manifest:.*$/m) ?? []);
  return [readFileSync(MANIFEST, "utf8"), ...headers].join("\n");
}

function tokensInCrase(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
}

function isPathOfRoot(token: string): boolean {
  if (!EXTENSIONS.some((e) => token.endsWith(e))) return false;

  if (/[*?]/.test(token)) return false;
  const first = token.split("/")[0];
  if (first === undefined || first === token) return false;
  const target = join(ROOT, first);
  return existsSync(target) && statSync(target).isDirectory();
}

function pathsCited(): string[] {
  return [...new Set(tokensInCrase(manifest()).filter(isPathOfRoot))].sort();
}

describe("MANIFEST × the paths it cites", () => {
  it("the MANIFEST is not empty or illegible (empty guard)", () => {
    expect(pathsCited().length).toBeGreaterThan(80);
  });

  it("every path mentioned in MANIFEST exists on disk", () => {
    const quebrados = pathsCited().filter((p) => !existsSync(join(ROOT, p)));
    expect(
      quebrados,
      "o MANIFEST aponta para arquivo que não existe — renomearam o arquivo e a prosa ficou para trás?",
    ).toEqual([]);
  });

  it("every `Gate:` of the MANIFEST points to a test file that exists", () => {
    const cited = [...manifest().matchAll(/Gate:\s*`([^`\n]+)`/g)].map((m) => m[1]!);
    expect(cited.length, "nenhum `Gate:` encontrado — o formato do campo mudou?").toBeGreaterThan(
      0,
    );
    const quebrados = cited.filter((p) => !existsSync(join(ROOT, p)));
    expect(
      quebrados,
      "`Gate:` aponta para teste que não existe — a migration parece desguardada para quem ler",
    ).toEqual([]);
  });
});
