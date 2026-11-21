import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

let creds = lerCreds();
const EVIDENCE = path.join(process.cwd(), "evidence", "moeda-da-organizacao");
mkdirSync(EVIDENCE, { recursive: true });

async function loginAdmin(page: Page): Promise<void> {
  creds = await loginComoAdmin(page, creds);
}

/** Código único por execução — reruns num banco compartilhado ficam verdes. */
const SUFIXO = Date.now().toString(36);

test.describe.configure({ timeout: 90_000 });

test.describe("moeda da organização", () => {
  test.afterEach(async ({ page }) => {
    // Devolve o padrão para não vazar estado a outros specs do mesmo banco.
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

  test("mudar para peso mexicano persiste depois de recarregar", async ({ page }) => {
    await loginAdmin(page);
    await page.goto("/app/settings/tenant");

    const moeda = page.locator("#currency");
    await expect(moeda).toBeVisible();
    // Estado inicial: a única organização deste banco local nasce em BRL.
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

  test("produto em peso mexicano mostra o preço na convenção do México", async ({ page }) => {
    await loginAdmin(page);

    // Precondição: a organização precisa estar em MXN para este produto herdar.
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

    const codigo = `E2E-MXN-${SUFIXO}`;
    await page.getByTestId("produto-codigo").fill(codigo);
    await page.getByLabel(/^Nome$/).fill("Producto de prueba MXN");
    await page.getByTestId("produto-preco").fill("249,90");
    await page.getByTestId("salvar-produto").click();
    await expect(page.getByText(/produto cadastrado/i)).toBeVisible({ timeout: 15_000 });

    const linha = page.getByTestId(`produto-${codigo}`);
    await expect(linha).toBeVisible({ timeout: 15_000 });

    await expect(linha).toContainText("$249.90");
    await expect(linha).not.toContainText("MXN 249,90");

    await page.screenshot({ path: path.join(EVIDENCE, "moeda-04-produto-mxn.png") });
  });
});
