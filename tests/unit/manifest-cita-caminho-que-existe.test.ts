import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const MANIFEST = join(RAIZ, "supabase", "migrations", "MANIFEST.md");

/** Extensões que denunciam um arquivo do repo (e não uma tabela ou um slug). */
const EXTENSOES = [".ts", ".tsx", ".sql", ".md", ".sh", ".yml", ".yaml", ".json"];

function manifesto(): string {
  const dir = join(RAIZ, "supabase", "migrations");
  const cabecalhos = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .flatMap((f) => readFileSync(join(dir, f), "utf8").match(/^-- manifest:.*$/m) ?? []);
  return [readFileSync(MANIFEST, "utf8"), ...cabecalhos].join("\n");
}

function tokensEmCrase(texto: string): string[] {
  return [...texto.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!);
}

function ehCaminhoDaRaiz(token: string): boolean {
  if (!EXTENSOES.some((e) => token.endsWith(e))) return false;
  // Glob é padrão, não caminho: `docs/specs/0X-spec-*.md` descreve um conjunto.
  if (/[*?]/.test(token)) return false;
  const primeiro = token.split("/")[0];
  if (primeiro === undefined || primeiro === token) return false;
  const alvo = join(RAIZ, primeiro);
  return existsSync(alvo) && statSync(alvo).isDirectory();
}

function caminhosCitados(): string[] {
  return [...new Set(tokensEmCrase(manifesto()).filter(ehCaminhoDaRaiz))].sort();
}

describe("MANIFEST × os caminhos que ele cita", () => {
  it("o MANIFEST não vem vazio nem ilegível (guarda de vacuidade)", () => {
    expect(caminhosCitados().length).toBeGreaterThan(80);
  });

  it("todo caminho citado no MANIFEST existe no disco", () => {
    const quebrados = caminhosCitados().filter((p) => !existsSync(join(RAIZ, p)));
    expect(
      quebrados,
      "o MANIFEST aponta para arquivo que não existe — renomearam o arquivo e a prosa ficou para trás?",
    ).toEqual([]);
  });

  it("todo `Gate:` do MANIFEST aponta para um arquivo de teste que existe", () => {
    const citados = [...manifesto().matchAll(/Gate:\s*`([^`\n]+)`/g)].map((m) => m[1]!);
    expect(citados.length, "nenhum `Gate:` encontrado — o formato do campo mudou?").toBeGreaterThan(
      0,
    );
    const quebrados = citados.filter((p) => !existsSync(join(RAIZ, p)));
    expect(
      quebrados,
      "`Gate:` aponta para teste que não existe — a migration parece desguardada para quem ler",
    ).toEqual([]);
  });
});
