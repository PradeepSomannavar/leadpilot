import { test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

/** As duas abas que montam o formulário. */
const ABAS = [
  { aba: "parceiro", rotulo: "parceiro" },
  { aba: "oficial", rotulo: "canal oficial" },
] as const;

async function transbordo(page: Page): Promise<{ px: number; detalhe: string }> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    const form = document.querySelector<HTMLElement>("[data-formulario-do-modelo]");
    const janela = document.documentElement.clientWidth;
    const doBody = document.body.scrollWidth - janela;
    const doMain = main ? main.scrollWidth - main.clientWidth : 0;
    return {
      px: Math.max(doBody, doMain),
      detalhe:
        `janela=${janela} body=${document.body.scrollWidth} ` +
        `main=${main?.scrollWidth ?? "?"}/${main?.clientWidth ?? "?"} ` +
        `form=${form ? `${form.scrollWidth}/${form.clientWidth}` : "ausente"}`,
    };
  });
}

async function medirEstavel(page: Page) {
  let anterior = Number.NaN;
  for (let i = 0; i < 20; i++) {
    const medida = await transbordo(page);
    if (medida.px === anterior) return medida;
    anterior = medida.px;
    await page.waitForTimeout(150);
  }
  return transbordo(page);
}

/** O que a aba ofereceu ao abrir: o formulário, ou o motivo de ele não existir. */
type Abertura =
  | { formulario: true }
  | { formulario: false; motivo: "canal-oficial-desconectado" | "sem-criacao" };

async function abrirAba(page: Page, aba: string): Promise<Abertura> {
  await page.goto(`/app/connections?aba=${aba}&sub=templates`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("tab", { name: /^(Modelos|Modelos do parceiro|Templates da Meta)$/ })
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });

  // Duas telas possíveis: a aba com o botão que abre o formulário, ou o cartão
  // que avisa que não há canal oficial conectado — a ÚNICA saída sem form.
  const criar = page.getByRole("button", { name: /^Criar modelo$/ });
  const semCanal = page.getByText(/Canal oficial não conectado/);
  await expect(
    criar.or(semCanal).first(),
    `a aba "${aba}" não montou: nem "Criar modelo", nem o aviso de canal desconectado`,
  ).toBeVisible({ timeout: 60_000 });

  if ((await semCanal.count()) > 0)
    return { formulario: false, motivo: "canal-oficial-desconectado" };
  if ((await criar.count()) === 0) return { formulario: false, motivo: "sem-criacao" };

  await criar.first().click();
  // A espera é o FORMULÁRIO, não o botão: sem esta linha, um formulário que não
  // abre deixa o caso medindo a lista e chamando isso de verde.
  await expect(
    page.locator("[data-formulario-do-modelo]"),
    `a aba "${aba}" tem "Criar modelo" e o clique não abriu o formulário`,
  ).toBeVisible();
  return { formulario: true };
}

test("o formulário de modelo não estoura a tela em 375px, nas duas abas", async ({ page }) => {
  const creds = lerCreds();
  await loginComoAdmin(page, creds);

  for (const { aba, rotulo } of ABAS) {
    const abertura = await abrirAba(page, aba);

    if (!abertura.formulario) {
      test
        .info()
        .annotations.push({
          type: "medida",
          description: `${rotulo}: NÃO medido (${abertura.motivo})`,
        });
      expect(
        abertura.motivo,
        `a aba do ${rotulo} abriu sem "Criar modelo" — o formulário deixou de ser oferecido ali`,
      ).toBe("canal-oficial-desconectado");
      test.skip(
        true,
        `a aba do ${rotulo} não existe nesta instalação: canal oficial não conectado`,
      );
    }

    const { px, detalhe } = await medirEstavel(page);
    test.info().annotations.push({
      type: "medida",
      description: `${rotulo} (criar): ${detalhe} → ${px}px`,
    });
    expect(
      px,
      `a aba do ${rotulo} passa da tela em 375px com o formulário aberto — ${detalhe}`,
    ).toBeLessThanOrEqual(1);

    const doFormulario = await page.evaluate(() => {
      const form = document.querySelector<HTMLElement>("[data-formulario-do-modelo]")!;
      return { scroll: form.scrollWidth, client: form.clientWidth };
    });
    expect(
      doFormulario.scroll,
      `o formulário da aba do ${rotulo} passa da própria caixa: ${doFormulario.scroll}/${doFormulario.client}`,
    ).toBeLessThanOrEqual(doFormulario.client + 1);
  }

  await page.goto("/app/connections?aba=parceiro&sub=templates", { waitUntil: "domcontentloaded" });
  const primeira = page.locator("ul > li button[aria-expanded]").first();
  const temModelo = await primeira
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!temModelo, "a organização não tem modelo espelhado para editar");

  await primeira.click();
  await page
    .getByRole("button", { name: /^Editar$/ })
    .first()
    .click();
  await expect(page.locator('[data-formulario-do-modelo="editar"]')).toBeVisible();

  const doEditar = await medirEstavel(page);
  test.info().annotations.push({
    type: "medida",
    description: `editar: ${doEditar.detalhe} → ${doEditar.px}px`,
  });
  expect(
    doEditar.px,
    `o formulário de editar passa da tela — ${doEditar.detalhe}`,
  ).toBeLessThanOrEqual(1);
});
