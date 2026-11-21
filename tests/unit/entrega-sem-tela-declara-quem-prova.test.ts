import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const PASTA = path.join(RAIZ, "evidence", "calendario");
const DECLARACAO = /^\s*prova-em-tela:\s*(\S+)\s*$/gim;

function temTesteVivo(fonte: string): boolean {
  const semComentarios = fonte.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ");
  return /(^|[^.\w])(test|it)\s*\(/.test(semComentarios);
}

function alvosDeclarados(conteudo: string): string[] {
  return [...conteudo.matchAll(DECLARACAO)].map((m) => {
    const alvo = m[1];
    if (alvo === undefined) throw new Error(`declaração casou sem alvo: ${m[0]}`);
    return alvo;
  });
}

describe("frente sem tela declara quem a prova em tela", () => {
  it("toda spec citada como prova-em-tela existe no disco", () => {
    if (!existsSync(PASTA)) return; // a entrega ainda não produziu evidência

    const quebrados: string[] = [];
    for (const arquivo of readdirSync(PASTA).filter((f) => f.endsWith(".md"))) {
      const conteudo = readFileSync(path.join(PASTA, arquivo), "utf-8");
      for (const alvo of alvosDeclarados(conteudo)) {
        if (!existsSync(path.join(RAIZ, alvo))) quebrados.push(`${arquivo} → ${alvo}`);
      }
    }

    expect(
      quebrados,
      "Relatório de entrega cita uma prova em tela que NÃO existe. A DECISÃO 21 " +
        "permite fechar frente sem pixel, mas o endereço declarado tem de ser real — " +
        "senão a obrigação evapora sem ninguém ver. Crie a spec ou corrija o caminho.",
    ).toEqual([]);
  });

  it("a spec citada tem teste DE VERDADE — arquivo vazio ou só .skip não fecha dívida", () => {
    if (!existsSync(PASTA)) return;

    const vazias: string[] = [];
    for (const arquivo of readdirSync(PASTA).filter((f) => f.endsWith(".md"))) {
      const conteudo = readFileSync(path.join(PASTA, arquivo), "utf-8");
      for (const alvo of alvosDeclarados(conteudo)) {
        const caminho = path.join(RAIZ, alvo);
        if (!existsSync(caminho)) continue; // o caso acima já cobre
        if (!temTesteVivo(readFileSync(caminho, "utf-8"))) vazias.push(`${arquivo} → ${alvo}`);
      }
    }

    expect(
      vazias,
      "A spec citada existe mas NÃO TEM TESTE VIVO — está vazia, ou só com .skip/.fixme. " +
        "`touch` fecharia a dívida sem provar nada, e `.skip` fecha com cara de trabalho começado. " +
        "Enquanto a frente está aberta, a spec pulada é o marcador legítimo (DECISÃO 21.3); " +
        "o relatório ENTREGA-*.md, porém, é o artefato de FECHAMENTO — escrevê-lo exige o teste real.",
    ).toEqual([]);
  });

  it("CONTROLE: a varredura alcança a pasta — zero relatórios não é verde de graça", () => {
    if (!existsSync(PASTA)) return;
    const lidos = readdirSync(PASTA).filter((f) => f.endsWith(".md"));
    expect(
      lidos.length,
      `A varredura não achou nenhum .md em evidence/calendario. Ou a pasta esvaziou, ` +
        `ou o filtro parou de casar — e nos dois casos os testes acima passam sem medir nada.`,
    ).toBeGreaterThan(0);
  });

  it("CONTROLE: o detector de spec-vazia enxerga uma spec vazia", () => {
    // Sem este par, o reforço acima pode nascer morto e ninguém ver — o mesmo
    // buraco que o controle da declaração evita para a outra metade.
    expect(temTesteVivo("")).toBe(false);
    expect(temTesteVivo('test.skip("depois eu faço", () => {});')).toBe(false);
    expect(temTesteVivo('test.fixme("quebrado", () => {});')).toBe(false);
    expect(temTesteVivo('test("marca pela tela", async ({ page }) => { await page.goto("/"); });')).toBe(true);
    expect(temTesteVivo('  it("faz algo", () => {});')).toBe(true);
  });

  it("CONTROLE: o detector enxerga uma declaração quebrada", () => {
    // Sem este caso, o teste acima fica verde se a regex parar de casar —
    // e verde por instrumento morto é indistinguível de verde por estar tudo certo.
    const amostra = "prova-em-tela: tests/e2e/nao-existe-de-proposito.spec.ts\n";
    const achados = [...amostra.matchAll(DECLARACAO)].map((m) => m[1]);
    expect(achados).toEqual(["tests/e2e/nao-existe-de-proposito.spec.ts"]);
    expect(existsSync(path.join(RAIZ, achados[0]!))).toBe(false);
  });
});
