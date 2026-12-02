import { esperarARevelacaoNasCargas, expect, test, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const wait = 60_000;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("connect Google calendar", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    page = await browser.newPage();
    esperarARevelacaoNasCargas(page);
    await loginComoAdmin(page, lerCreds());
  });

  test.afterAll(async () => {
    await page.close();
  });

  test("without a Google key, Calendar opens and explains what's missing", async () => {
    await page.goto("/app/agenda");

    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });
    await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

    await expect(page.getByTestId("conectar-google")).toHaveCount(0);

    const explanation = page.getByTestId("google-nao-configurado");
    await expect(explanation).toBeVisible();
    await expect(explanation).toContainText(/não é nada que você tenha feito/i);
    await expect(explanation).toContainText(/quem instalou/i);
    await expect(explanation).toContainText(/funciona normalmente/i);

    const body = await explanation.innerText();
    const withoutOblock = body.replace((await page.getByTestId("o-que-falta").innerText().catch(() => "")) || "\u0000", "");
    expect(withoutOblock, `código cru na frase: ${withoutOblock}`).not.toMatch(/[a-z]+_[a-z]+_[a-z]+/);
  });

  test.skip("connect Google calendar through the screen and see the track change", async () => {







  });
});
