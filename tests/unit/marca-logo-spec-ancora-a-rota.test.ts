import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const CAMINHO_SPEC = path.join(RAIZ, "tests/e2e/marca-logo.spec.ts");
const CAMINHO_CONFIG = path.join(RAIZ, "playwright.config.ts");

const SPEC = readFileSync(CAMINHO_SPEC, "utf8");
const CONFIG = readFileSync(CAMINHO_CONFIG, "utf8");

/** O corpo de uma função de topo de arquivo, do `{` ao `\n}` da coluna zero. */
function corpoDaFuncao(fonte: string, assinatura: string): string {
  const inicio = fonte.indexOf(assinatura);
  expect(inicio, `não achei \`${assinatura}\` em ${CAMINHO_SPEC}`).toBeGreaterThan(-1);
  const fim = fonte.indexOf("\n}\n", inicio);
  expect(fim, `\`${assinatura}\` não fecha na coluna zero`).toBeGreaterThan(inicio);
  return fonte.slice(inicio, fim);
}

describe("marca-logo.spec.ts: o desafio de MFA espera um estado terminal", () => {
  const corpo = corpoDaFuncao(SPEC, "async function loginComTotp(");

  it("decide por corrida entre os DOIS desfechos, e não por relógio", () => {
    expect(
      corpo,
      "sem `Promise.race`, o helper voltou a apostar num relógio para decidir se o " +
        "login entrou — que é o defeito da issue #274",
    ).toContain("Promise.race");
    expect(
      corpo,
      "a recusa do formulário (`role=alert` do MfaForm) é um dos dois estados terminais; " +
        "sem ela a corrida tem um lado só e volta a ser um relógio",
    ).toContain('getByRole("alert")');
  });

  it("não redigita um código antes de a tentativa anterior terminar", () => {
    // Uma segunda digitação por caminho de exceção é a assinatura exata do
    // helper antigo: `try { waitForURL } catch { dorme; redigita }`.
    expect(
      corpo.match(/page\.keyboard\.type\(/g)?.length ?? 0,
      "o helper voltou a ter mais de um ponto de digitação fora do laço de tentativas",
    ).toBe(1);
    expect(
      corpo,
      "o `catch` que engolia o estouro do `waitForURL` voltou: ele é o que permitia " +
        "digitar por cima de uma tela que já tinha navegado",
    ).not.toMatch(/}\s*catch\s*(\([^)]*\))?\s*{/);
  });

  it("nenhuma espera pela URL aposta num teto curto", () => {
    for (const chamada of corpo.match(/waitForURL\([^;]*?\)/gs) ?? []) {
      const teto = chamada.match(/timeout:\s*([0-9_]+)/);
      if (!teto) continue;
      expect(
        Number(teto[1]!.replace(/_/g, "")),
        `\`${chamada.replace(/\s+/g, " ")}\` desiste cedo demais: numa máquina carregada ` +
          "o verifyMfa demora mais que isso e a página navega depois do estouro",
      ).toBeGreaterThanOrEqual(30_000);
    }
  });

  it("todo clique tem teto — o config do Playwright não dá nenhum", () => {
    const configTemTeto = /actionTimeout\s*:/.test(CONFIG);
    if (configTemTeto) return; // o teto passou a vir do config; a guarda local perde a razão
    for (const clique of corpo.match(/\.click\([^)]*\)/g) ?? []) {
      expect(
        clique,
        "sem `actionTimeout` no playwright.config.ts (default 0 = sem teto), um clique sem " +
          "teto próprio espera até o timeout do CASO quando o controle sumiu",
      ).toMatch(/timeout:\s*[0-9_]+/);
    }
  });
});

describe("marca-logo.spec.ts: a prévia só é medida depois de a rota ser provada", () => {
  it("a âncora fica ENTRE o toast de sucesso e a medição da prévia", () => {
    const iPrevia = SPEC.indexOf("[data-previa-do-logo='claro'] img");
    expect(iPrevia, "não achei a medição da prévia clara").toBeGreaterThan(-1);

    const iToast = SPEC.lastIndexOf("logo atualizado", iPrevia);
    expect(iToast, "não achei a asserção do toast antes da prévia").toBeGreaterThan(-1);

    const iAncora = SPEC.lastIndexOf("aindaNaTelaDeMarca(page", iPrevia);
    expect(
      iAncora,
      "a prévia é medida sem provar a rota antes. O toast NÃO serve de âncora: o " +
        "`<Toaster/>` mora no layout raiz e sobrevive à troca de rota, então " +
        '"Logo atualizado" verde + prévia ausente é o que se vê quando a página já é outra',
    ).toBeGreaterThan(iToast);
  });

  it("a âncora prova a URL E o campo montado", () => {
    const corpo = corpoDaFuncao(SPEC, "async function aindaNaTelaDeMarca(");
    expect(corpo, "a âncora parou de provar a rota").toContain("toHaveURL");
    expect(
      corpo,
      "a âncora parou de provar que o campo de logo está montado — só a URL deixaria passar " +
        "uma casca trocada na mesma rota",
    ).toContain("toBeAttached");
  });
});
