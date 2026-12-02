import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const FOLDER = path.join(ROOT, "evidence", "calendario");
const DECLARATION = /^\s*prova-em-tela:\s*(\S+)\s*$/gim;

function hasTestAlive(source: string): boolean {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  return /(^|[^.\w])(test|it)\s*\(/.test(withoutComments);
}

function alvosDeclared(content: string): string[] {
  return [...content.matchAll(DECLARATION)].map((m) => {
    const target = m[1];
    if (target === undefined) throw new Error(`declaração casou sem alvo: ${m[0]}`);
    return target;
  });
}

describe("front without screen declares who tries it on screen", () => {
  it("every spec mentioned as proof-on-screen exists on disk", () => {
    if (!existsSync(FOLDER)) return;

    const quebrados: string[] = [];
    for (const file of readdirSync(FOLDER).filter((f) => f.endsWith(".md"))) {
      const content = readFileSync(path.join(FOLDER, file), "utf-8");
      for (const target of alvosDeclared(content)) {
        if (!existsSync(path.join(ROOT, target))) quebrados.push(`${file} → ${target}`);
      }
    }

    expect(
      quebrados,
      "Relatório de entrega cita uma prova em tela que NÃO existe. A DECISÃO 21 " +
        "permite fechar frente sem pixel, mas o endereço declarado tem de ser real — " +
        "senão a obrigação evapora sem ninguém ver. Crie a spec ou corrija o caminho.",
    ).toEqual([]);
  });

  it("the spec mentioned has a REAL test — empty file or just .skip does not close debt", () => {
    if (!existsSync(FOLDER)) return;

    const empty: string[] = [];
    for (const file of readdirSync(FOLDER).filter((f) => f.endsWith(".md"))) {
      const content = readFileSync(path.join(FOLDER, file), "utf-8");
      for (const target of alvosDeclared(content)) {
        const pathLocal = path.join(ROOT, target);
        if (!existsSync(pathLocal)) continue;
        if (!hasTestAlive(readFileSync(pathLocal, "utf-8"))) empty.push(`${file} → ${target}`);
      }
    }

    expect(
      empty,
      "A spec citada existe mas NÃO TEM TESTE VIVO — está vazia, ou só com .skip/.fixme. " +
        "`touch` fecharia a dívida sem provar nada, e `.skip` fecha com cara de trabalho começado. " +
        "Enquanto a frente está aberta, a spec pulada é o marcador legítimo (DECISÃO 21.3); " +
        "o relatório ENTREGA-*.md, porém, é o artefato de FECHAMENTO — escrevê-lo exige o teste real.",
    ).toEqual([]);
  });

  it("CONTROL: scan reaches folder — zero reports is not green for free", () => {
    if (!existsSync(FOLDER)) return;
    const read = readdirSync(FOLDER).filter((f) => f.endsWith(".md"));
    expect(
      read.length,
      `A varredura não achou nenhum .md em evidence/calendario. Ou a pasta esvaziou, ` +
        `ou o filtro parou de casar — e nos dois casos os testes acima passam sem medir nada.`,
    ).toBeGreaterThan(0);
  });

  it("CONTROL: the empty spec detector sees an empty spec", () => {


    expect(hasTestAlive("")).toBe(false);
    expect(hasTestAlive('test.skip("depois eu faço", () => {});')).toBe(false);
    expect(hasTestAlive('test.fixme("quebrado", () => {});')).toBe(false);
    expect(hasTestAlive('test("marca pela tela", async ({ page }) => { await page.goto("/"); });')).toBe(true);
    expect(hasTestAlive('  it("faz algo", () => {});')).toBe(true);
  });

  it("CONTROL: the detector sees a broken statement", () => {


    const sample = "prova-em-tela: tests/e2e/nao-existe-de-proposito.spec.ts\n";
    const achados = [...sample.matchAll(DECLARATION)].map((m) => m[1]);
    expect(achados).toEqual(["tests/e2e/nao-existe-de-proposito.spec.ts"]);
    expect(existsSync(path.join(ROOT, achados[0]!))).toBe(false);
  });
});
