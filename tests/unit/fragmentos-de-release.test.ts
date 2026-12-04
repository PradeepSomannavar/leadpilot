import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { calcularBump, FragmentoInvalido, parseFragmento } from "@/lib/release/fragmento";

const DIR = path.join(process.cwd(), ".changes");

function files(): string[] {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => f.endsWith(".md")).sort();
}


const NAME_VALIDO = /^[a-z0-9][a-z0-9-]*\.md$/;

describe(".changes/ fragments are in shape to reach the screen", () => {
  it("the directory exists — without it the release cut has nowhere to read it", () => {
    expect(fs.existsSync(DIR), ".changes/ sumiu: veja docs/doctrine/versionamento.md").toBe(true);
  });

  it.each(files())("%s is readable, valid and named in kebab-case", (file) => {
    expect(file, `nome fora do padrão kebab-case: ${file}`).toMatch(NAME_VALIDO);
    const text = fs.readFileSync(path.join(DIR, file), "utf8");
    expect(() => parseFragmento(file, text)).not.toThrow();
  });

  it("the set produces a number, or there is no release to cut", () => {
    const impactos = files().map((a) => parseFragmento(a, fs.readFileSync(path.join(DIR, a), "utf8")).impacto);
    if (impactos.length === 0) {
      expect(() => calcularBump(impactos)).toThrow(FragmentoInvalido);
      return;
    }
    expect(["patch", "minor", "major"]).toContain(calcularBump(impactos));
  });

  it("a malformed fragment is rejected (validation is alive, empty directory or not)", () => {
    expect(() => parseFragmento("ruim.md", "sem frontmatter nenhum")).toThrow(FragmentoInvalido);
    expect(() =>
      parseFragmento("ruim.md", "---\nimpacto: minor\nsecao: corrigido\ntitulo: x\n---\n\ncorpo"),
    ).toThrow(FragmentoInvalido);
  });

  it("title with quotation mark IN THE MIDDLE reaches the screen in full", () => {
    const withAspa = parseFragmento(
      "x.md",
      ['---', 'impacto: nada_mudou', 'secao: corrigido',
       'titulo: "Quero 2 iPhone 15" volta a encontrar o iPhone 15', '---', '', 'corpo.'].join("\n"),
    );
    expect(withAspa.titulo).toBe('"Quero 2 iPhone 15" volta a encontrar o iPhone 15');
  });

  it("quotation marks surrounding the entire title continue to be removed (control)", () => {


    const envolvido = parseFragmento(
      "x.md",
      ['---', 'impacto: nada_mudou', 'secao: corrigido',
       'titulo: "o título inteiro entre aspas"', '---', '', 'corpo.'].join("\n"),
    );
    expect(envolvido.titulo).toBe("o título inteiro entre aspas");
  });
});
