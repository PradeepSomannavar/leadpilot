import { test, expect, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

const TABS = [
  { aba: "parceiro", rotulo: "parceiro" },
  { aba: "oficial", rotulo: "canal oficial" },
] as const;

async function transbordo(page: Page): Promise<{ px: number; detalhe: string }> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    const form = document.querySelector<HTMLElement>("[data-formulario-do-modelo]");
    const window = document.documentElement.clientWidth;
    const ofBody = document.body.scrollWidth - window;
    const ofMain = main ? main.scrollWidth - main.clientWidth : 0;
    return {
      px: Math.max(ofBody, ofMain),
      detalhe:
        `janela=${window} body=${document.body.scrollWidth} ` +
        `main=${main?.scrollWidth ?? "?"}/${main?.clientWidth ?? "?"} ` +
        `form=${form ? `${form.scrollWidth}/${form.clientWidth}` : "ausente"}`,
    };
  });
}

async function measureStable(page: Page) {
  let previous = Number.NaN;
  for (let i = 0; i < 20; i++) {
    const measurement = await transbordo(page);
    if (measurement.px === previous) return measurement;
    previous = measurement.px;
    await page.waitForTimeout(150);
  }
  return transbordo(page);
}

type Opening =
  | { formulario: true }
  | { formulario: false; motivo: "canal-oficial-desconectado" | "sem-criacao" };

async function openTab(page: Page, tab: string): Promise<Opening> {
  await page.goto(`/app/connections?aba=${tab}&sub=templates`, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("tab", { name: /^(Modelos|Modelos do parceiro|Templates da Meta)$/ })
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });

  const create = page.getByRole("button", { name: /^Criar modelo$/ });
  const withoutChannel = page.getByText(/Canal oficial não conectado/);
  await expect(
    create.or(withoutChannel).first(),
    `a aba "${tab}" não montou: nem "Criar modelo", nem o aviso de canal desconectado`,
  ).toBeVisible({ timeout: 60_000 });

  if ((await withoutChannel.count()) > 0)
    return { formulario: false, motivo: "canal-oficial-desconectado" };
  if ((await create.count()) === 0) return { formulario: false, motivo: "sem-criacao" };

  await create.first().click();
  await expect(
    page.locator("[data-formulario-do-modelo]"),
    `a aba "${tab}" tem "Criar modelo" e o clique não abriu o formulário`,
  ).toBeVisible();
  return { formulario: true };
}

test("the template form does not overflow the screen by 375px, in both tabs", async ({ page }) => {
  const creds = readCredentials();
  await loginAsAdmin(page, creds);

  for (const { aba: tab, rotulo: label } of TABS) {
    const opening = await openTab(page, tab);

    if (!opening.formulario) {
      test
        .info()
        .annotations.push({
          type: "medida",
          description: `${label}: NÃO medido (${opening.motivo})`,
        });
      expect(
        opening.motivo,
        `a aba do ${label} abriu sem "Criar modelo" — o formulário deixou de ser oferecido ali`,
      ).toBe("canal-oficial-desconectado");
      test.skip(
        true,
        `a aba do ${label} não existe nesta instalação: canal oficial não conectado`,
      );
    }

    const { px, detalhe } = await measureStable(page);
    test.info().annotations.push({
      type: "medida",
      description: `${label} (criar): ${detalhe} → ${px}px`,
    });
    expect(
      px,
      `a aba do ${label} passa da tela em 375px com o formulário aberto — ${detalhe}`,
    ).toBeLessThanOrEqual(1);

    const ofForm = await page.evaluate(() => {
      const form = document.querySelector<HTMLElement>("[data-formulario-do-modelo]")!;
      return { scroll: form.scrollWidth, client: form.clientWidth };
    });
    expect(
      ofForm.scroll,
      `o formulário da aba do ${label} passa da própria caixa: ${ofForm.scroll}/${ofForm.client}`,
    ).toBeLessThanOrEqual(ofForm.client + 1);
  }

  await page.goto("/app/connections?aba=parceiro&sub=templates", { waitUntil: "domcontentloaded" });
  const first = page.locator("ul > li button[aria-expanded]").first();
  const hasTemplate = await first
    .waitFor({ state: "visible", timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  test.skip(!hasTemplate, "a organização não tem modelo espelhado para editar");

  await first.click();
  await page
    .getByRole("button", { name: /^Editar$/ })
    .first()
    .click();
  await expect(page.locator('[data-formulario-do-modelo="editar"]')).toBeVisible();

  const ofEdit = await measureStable(page);
  test.info().annotations.push({
    type: "medida",
    description: `editar: ${ofEdit.detalhe} → ${ofEdit.px}px`,
  });
  expect(
    ofEdit.px,
    `o formulário de editar passa da tela — ${ofEdit.detalhe}`,
  ).toBeLessThanOrEqual(1);
});
