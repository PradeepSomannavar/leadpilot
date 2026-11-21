import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { calcularBump, FragmentoInvalido, parseFragmento } from "@/lib/release/fragmento";

const DIR = path.join(process.cwd(), ".changes");

function arquivos(): string[] {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => f.endsWith(".md")).sort();
}

/** kebab-case: o nome vira parte do diff, e maiúscula/espaço quebram em outro SO. */
const NOME_VALIDO = /^[a-z0-9][a-z0-9-]*\.md$/;

describe("os fragmentos de .changes/ estão em forma de chegar à tela", () => {
  it("o diretório existe — sem ele o corte de release não tem de onde ler", () => {
    expect(fs.existsSync(DIR), ".changes/ sumiu: veja docs/doctrine/versionamento.md").toBe(true);
  });

  it.each(arquivos())("%s é legível, válido e nomeado em kebab-case", (arquivo) => {
    expect(arquivo, `nome fora do padrão kebab-case: ${arquivo}`).toMatch(NOME_VALIDO);
    const texto = fs.readFileSync(path.join(DIR, arquivo), "utf8");
    expect(() => parseFragmento(arquivo, texto)).not.toThrow();
  });

  it("o conjunto produz um número, ou não há release a cortar", () => {
    const impactos = arquivos().map((a) => parseFragmento(a, fs.readFileSync(path.join(DIR, a), "utf8")).impacto);
    if (impactos.length === 0) {
      expect(() => calcularBump(impactos)).toThrow(FragmentoInvalido);
      return;
    }
    expect(["patch", "minor", "major"]).toContain(calcularBump(impactos));
  });

  it("um fragmento malformado É recusado (a validação está viva, com o diretório vazio ou não)", () => {
    expect(() => parseFragmento("ruim.md", "sem frontmatter nenhum")).toThrow(FragmentoInvalido);
    expect(() =>
      parseFragmento("ruim.md", "---\nimpacto: minor\nsecao: corrigido\ntitulo: x\n---\n\ncorpo"),
    ).toThrow(FragmentoInvalido);
  });

  it("título com aspa NO MEIO chega inteiro à tela", () => {
    const comAspa = parseFragmento(
      "x.md",
      ['---', 'impacto: nada_mudou', 'secao: corrigido',
       'titulo: "Quero 2 iPhone 15" volta a encontrar o iPhone 15', '---', '', 'corpo.'].join("\n"),
    );
    expect(comAspa.titulo).toBe('"Quero 2 iPhone 15" volta a encontrar o iPhone 15');
  });

  it("aspas que ENVOLVEM o título inteiro continuam sendo removidas (controle)", () => {
    // Sem este caso, "nunca tirar aspa" satisfaria o anterior — e aí todo
    // título escrito no estilo YAML chegaria com as aspas na tela.
    const envolvido = parseFragmento(
      "x.md",
      ['---', 'impacto: nada_mudou', 'secao: corrigido',
       'titulo: "o título inteiro entre aspas"', '---', '', 'corpo.'].join("\n"),
    );
    expect(envolvido.titulo).toBe("o título inteiro entre aspas");
  });
});
