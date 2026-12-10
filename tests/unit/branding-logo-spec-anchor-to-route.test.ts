import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const PATH_SPEC = path.join(ROOT, "tests/e2e/branding-logo.spec.ts");
const PATH_CONFIG = path.join(ROOT, "playwright.config.ts");

const SPEC = readFileSync(PATH_SPEC, "utf8");
const CONFIG = readFileSync(PATH_CONFIG, "utf8");


function bodyOfFunction(source: string, signature: string): string {
  const start = source.indexOf(signature);
  expect(start, `não achei \`${signature}\` em ${PATH_SPEC}`).toBeGreaterThan(-1);
  const end = source.indexOf("\n}\n", start);
  expect(end, `\`${signature}\` não fecha na coluna zero`).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe("logomark.spec.ts: MFA challenge expects terminal state", () => {
  const body = bodyOfFunction(SPEC, "async function loginComTotp(");

  it("decides by race between the TWO outcomes, not by clock", () => {
    expect(
      body,
      "sem `Promise.race`, o helper voltou a apostar num relógio para decidir se o " +
        "login entrou — que é o defeito da issue #274",
    ).toContain("Promise.race");
    expect(
      body,
      "a recusa do formulário (`role=alert` do MfaForm) é um dos dois estados terminais; " +
        "sem ela a corrida tem um lado só e volta a ser um relógio",
    ).toContain('getByRole("alert")');
  });

  it("does not re-enter a code before the previous attempt has finished", () => {


    expect(
      body.match(/page\.keyboard\.type\(/g)?.length ?? 0,
      "o helper voltou a ter mais de um ponto de digitação fora do laço de tentativas",
    ).toBe(1);
    expect(
      body,
      "o `catch` que engolia o estouro do `waitForURL` voltou: ele é o que permitia " +
        "digitar por cima de uma tela que já tinha navegado",
    ).not.toMatch(/}\s*catch\s*(\([^)]*\))?\s*{/);
  });

  it("no wait for URL bets on a short ceiling", () => {
    for (const call of body.match(/waitForURL\([^;]*?\)/gs) ?? []) {
      const ceiling = call.match(/timeout:\s*([0-9_]+)/);
      if (!ceiling) continue;
      expect(
        Number(ceiling[1]!.replace(/_/g, "")),
        `\`${call.replace(/\s+/g, " ")}\` desiste cedo demais: numa máquina carregada ` +
          "o verifyMfa demora mais que isso e a página navega depois do estouro",
      ).toBeGreaterThanOrEqual(30_000);
    }
  });

  it("every click has a ceiling — the Playwright config doesn't give any", () => {
    const configHasCeiling = /actionTimeout\s*:/.test(CONFIG);
    if (configHasCeiling) return;
    for (const click of body.match(/\.click\([^)]*\)/g) ?? []) {
      expect(
        click,
        "sem `actionTimeout` no playwright.config.ts (default 0 = sem teto), um clique sem " +
          "teto próprio espera até o timeout do CASO quando o controle sumiu",
      ).toMatch(/timeout:\s*[0-9_]+/);
    }
  });
});

describe("brand-logo.spec.ts: the preview is only measured after the route is tested", () => {
  it("the anchor is BETWEEN the success toast and the preview measurement", () => {
    const iPreview = SPEC.indexOf("[data-previa-do-logo='claro'] img");
    expect(iPreview, "não achei a medição da prévia clara").toBeGreaterThan(-1);

    const iToast = SPEC.lastIndexOf("logo atualizado", iPreview);
    expect(iToast, "não achei a asserção do toast antes da prévia").toBeGreaterThan(-1);

    const iAncora = SPEC.lastIndexOf("aindaNaTelaDeMarca(page", iPreview);
    expect(
      iAncora,
      "a prévia é medida sem provar a rota antes. O toast NÃO serve de âncora: o " +
        "`<Toaster/>` mora no layout raiz e sobrevive à troca de rota, então " +
        '"Logo atualizado" verde + prévia ausente é o que se vê quando a página já é outra',
    ).toBeGreaterThan(iToast);
  });

  it("the anchor proves the URL AND the mounted field", () => {
    const body = bodyOfFunction(SPEC, "async function aindaNaTelaDeMarca(");
    expect(body, "a âncora parou de provar a rota").toContain("toHaveURL");
    expect(
      body,
      "a âncora parou de provar que o campo de logo está montado — só a URL deixaria passar " +
        "uma casca trocada na mesma rota",
    ).toContain("toBeAttached");
  });
});
