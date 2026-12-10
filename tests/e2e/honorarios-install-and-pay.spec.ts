import { expect, test } from "./helpers/test";

import { readCredentials, loginAsOwner } from "./helpers/login-admin";
import { assertServerOwner } from "./utils/precondicao";

test.describe("Fees: Set up and record a payment", () => {
  test.beforeAll(async () => {
    await assertServerOwner(readCredentials().users.dono!.email);
  });

  test("from the panel menu to checkout, without paying double", async ({ page }) => {
    test.setTimeout(180_000);
    await loginAsOwner(page, readCredentials());

    await page.goto("/admin/dashboard");
    const port = page.locator('a[href="/admin/modulos"]').first();
    await expect(port, "o menu do painel não oferece porta para os módulos").toBeVisible();
    await port.click();
    await expect(page).toHaveURL(/\/admin\/modulos/);

    const card = page.getByTestId("modulo-honorarios");
    await expect(card).toBeVisible();
    const install = page.getByTestId("instalar-honorarios");
    if (await install.isVisible()) await install.click();
    await expect(card.getByText(/instalado/i), "o módulo não ficou instalado").toBeVisible({
      timeout: 30_000,
    });

    await page.goto("/app/analise");
    const portOfScreen = page.locator('a[href="/app/honorarios"]').first();
    await expect(portOfScreen, "instalado, o módulo não ganhou porta em Análise").toBeVisible();
    await portOfScreen.click();
    await expect(page).toHaveURL(/\/app\/honorarios/);

    const nameOfAccount = `Conta honorários e2e ${Date.now()}`;
    await page.goto("/app/settings/tenant/financeiro");
    await page.getByLabel(/nome da conta/i).fill(nameOfAccount);
    await page.getByRole("button", { name: /adicionar conta/i }).click();
    await expect(page.getByText(nameOfAccount).first()).toBeVisible();

    await page.goto("/app/honorarios");
    await page.getByTestId("contrato-modelo").selectOption("fixo");
    await page.getByTestId("contrato-valor-fixo").fill("3000");
    await page.getByTestId("criar-contrato").click();
    await expect(page.locator('tr[data-testid^="contrato-"]').first()).toBeVisible();

    await page.getByTestId("parcela-vencimento").fill("2026-12-10");
    await page.getByTestId("parcela-valor").fill("1234,56");
    await page.getByTestId("criar-parcela").click();
    const row = page.locator('tr[data-testid^="parcela-"]').first();
    await expect(row).toContainText(/pendente/i);

    await page.getByTestId("parcela-conta").selectOption({ label: nameOfAccount });
    await row.locator('[data-testid^="pagar-parcela-"]').dblclick();
    await expect(row, "a parcela não ficou paga").toContainText(/pago/i, { timeout: 15_000 });

    const accounts = (await (await page.request.get("/api/v1/financeiro/catalogo/contas")).json()) as {
      data: Array<{ id: string; name: string }>;
    };
    const account = accounts.data.find((c) => c.name === nameOfAccount);
    expect(account, "a conta criada pela tela não voltou da API").toBeDefined();

    const response = await page.request.get("/api/v1/financeiro/lancamentos");
    expect(response.ok()).toBe(true);
    const { data: releases } = (await response.json()) as {
      data: Array<{ account_id: string; amount_cents: number; direction: string }>;
    };
    const ofAccount = releases.filter((l) => l.account_id === account!.id);
    expect(ofAccount, "o clique duplo lançou a parcela mais de uma vez (ou nenhuma)").toHaveLength(1);
    expect(ofAccount[0]).toMatchObject({ amount_cents: 123456, direction: "in" });
  });
});
