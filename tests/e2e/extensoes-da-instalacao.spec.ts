import { waitForRevealOnLoads, expect, test } from "./helpers/test";

import { readCredentials, loginAsAdmin, loginAsOwner } from "./helpers/login-admin";
import { assertServerOwner } from "./utils/precondicao";

test.describe("Installation extensions", () => {
  test.beforeAll(async () => {
    await assertServerOwner(readCredentials().users.dono!.email);
  });

  test.describe("as server owner", () => {
    const session = `/tmp/e2e-sessao-dono-extensoes-${process.pid}.json`;
    test.use({ storageState: session });

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(90_000);
      const context = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        storageState: undefined,
      });
      context.on("page", waitForRevealOnLoads);
      const page = await context.newPage();
      await loginAsOwner(page, readCredentials());
      await context.storageState({ path: session });
      await context.close();
    });

    test("the door exists in the panel menu and leads to the screen", async ({ page }) => {
      await page.goto("/admin/configuracao");

      const port = page.getByRole("link", { name: /extensões/i }).first();
      await expect(port, "o painel não oferece porta para as extensões").toBeVisible();
      await port.click();

      await expect(page).toHaveURL(/\/admin\/extensoes/);
      await expect(page.getByTestId("tela-extensoes-da-instalacao")).toBeVisible();
    });

    test("without a catalog supported, the screen SAYS this — it does not go blank", async ({ page }) => {
      await page.goto("/admin/extensoes");

      const withoutCatalog = page.getByTestId("extensoes-sem-catalogo");
      const withCatalog = page.locator('[data-testid^="catalogo-"]').first();
      await expect(
        withoutCatalog.or(withCatalog),
        "a seção do catálogo não mostrou nem lista nem o motivo de estar vazia",
      ).toBeVisible();

      await expect(page.getByRole("heading", { name: /de onde vêm as extensões/i })).toBeVisible();
      await expect(page.getByRole("heading", { name: /instaladas neste servidor/i })).toBeVisible();
    });

    test("the path to the company screen exists and arrives", async ({ page }) => {
      await page.goto("/admin/extensoes");

      const pointer = page.getByTestId("ponteiro-extensoes-da-empresa");
      await expect(pointer).toBeVisible();
      await pointer.click();
      await expect(page).toHaveURL(/\/app\/extensions/);
    });
  });

  test("ORGANIZATION administrator does not enter the installation screen", async ({ page }) => {
    test.setTimeout(90_000);
    await loginAsAdmin(page, readCredentials());

    await page.goto("/admin/extensoes");
    await expect(
      page.getByTestId("tela-extensoes-da-instalacao"),
      "a tela das extensões da INSTALAÇÃO abriu para um admin de organização",
    ).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/admin\/extensoes/);
  });
});
