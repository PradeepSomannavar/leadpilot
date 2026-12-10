import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

let creds = readCredentials();
const EVIDENCE = path.join(process.cwd(), "evidence", "organization-currency");
mkdirSync(EVIDENCE, { recursive: true });

async function loginAdmin(page: Page): Promise<void> {
  creds = await loginAsAdmin(page, creds);
}

const SUFFIX = Date.now().toString(36);

test.describe.configure({ timeout: 90_000 });

test.describe("organization currency", () => {
  test.afterEach(async ({ page }) => {
    await page.goto("/app/settings/tenant");
    const moeda = page.locator("#currency");
    if (await moeda.isVisible().catch(() => false)) {
      await moeda.click();
      await page.getByRole("option", { name: /^BRL/ }).click();
    await page
      .locator("form")
      .filter({ has: page.locator("#currency") })
      .getByRole("button", { name: /salvar/i })
      .click();
      await expect(page.getByText(/organiza..o atualizada/i)).toBeVisible({ timeout: 10_000 });
    }
  });

  test("switching to Mexican peso persists after reloading", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/app/settings/tenant");

    const moeda = page.locator("#currency");
    await expect(moeda).toBeVisible();
    await expect(moeda).toContainText("BRL");

    await page.screenshot({ path: path.join(EVIDENCE, "moeda-01-antes.png") });

    await moeda.click();
    await page.getByRole("option", { name: /^MXN/ }).click();
    await page
      .locator("form")
      .filter({ has: page.locator("#currency") })
      .getByRole("button", { name: /salvar/i })
      .click();
    await expect(page.getByText(/organiza..o atualizada/i)).toBeVisible({ timeout: 10_000 });

    await page.screenshot({ path: path.join(EVIDENCE, "moeda-02-mxn-salvo.png") });

    await page.reload();
    await expect(page.locator("#currency")).toContainText("MXN");

    await page.screenshot({ path: path.join(EVIDENCE, "moeda-03-mxn-apos-reload.png") });
  });

  test("product in Mexican peso shows the price in Mexico convention", async ({ page }) => {
    await loginAdmin(page);

    await page.goto("/app/settings/tenant");
    await page.locator("#currency").click();
    await page.getByRole("option", { name: /^MXN/ }).click();
    await page
      .locator("form")
      .filter({ has: page.locator("#currency") })
      .getByRole("button", { name: /salvar/i })
      .click();
    await expect(page.getByText(/organiza..o atualizada/i)).toBeVisible({ timeout: 10_000 });

    await page.goto("/app/products");
    await expect(page.getByTestId("tela-produtos")).toBeVisible();
    await page.getByTestId("novo-produto").click();
    await expect(page.getByTestId("form-produto")).toBeVisible();

    const code = `E2E-MXN-${SUFFIX}`;
    await page.getByTestId("produto-codigo").fill(code);
    await page.getByLabel(/^Nome$/).fill("Producto de prueba MXN");
    await page.getByTestId("produto-preco").fill("249,90");
    await page.getByTestId("salvar-produto").click();
    await expect(page.getByText(/produto cadastrado/i)).toBeVisible({ timeout: 15_000 });

    const row = page.getByTestId(`produto-${code}`);
    await expect(row).toBeVisible({ timeout: 15_000 });

    await expect(row).toContainText("$249.90");
    await expect(row).not.toContainText("MXN 249,90");

    await page.screenshot({ path: path.join(EVIDENCE, "moeda-04-produto-mxn.png") });
  });
});
