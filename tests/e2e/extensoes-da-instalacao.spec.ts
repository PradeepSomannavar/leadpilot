import { esperarARevelacaoNasCargas, expect, test } from "./helpers/test";

import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";

test.describe("Installation extensions", () => {
  test.beforeAll(async () => {
    await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  });

  test.describe("como dono do servidor", () => {
    const sessao = `/tmp/e2e-sessao-dono-extensoes-${process.pid}.json`;
    test.use({ storageState: sessao });

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(90_000);
      const contexto = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        storageState: undefined,
      });
      contexto.on("page", esperarARevelacaoNasCargas);
      const page = await contexto.newPage();
      await loginComoDono(page, lerCreds());
      await contexto.storageState({ path: sessao });
      await contexto.close();
    });

    test("a porta existe no menu do painel e leva à tela", async ({ page }) => {
      await page.goto("/admin/configuracao");

      const porta = page.getByRole("link", { name: /extensões/i }).first();
      await expect(porta, "o painel não oferece porta para as extensões").toBeVisible();
      await porta.click();

      await expect(page).toHaveURL(/\/admin\/extensoes/);
      await expect(page.getByTestId("tela-extensoes-da-instalacao")).toBeVisible();
    });

    test("sem catálogo admitido, a tela DIZ isso — não fica em branco", async ({ page }) => {
      await page.goto("/admin/extensoes");

      const semCatalogo = page.getByTestId("extensoes-sem-catalogo");
      const comCatalogo = page.locator('[data-testid^="catalogo-"]').first();
      await expect(
        semCatalogo.or(comCatalogo),
        "a seção do catálogo não mostrou nem lista nem o motivo de estar vazia",
      ).toBeVisible();

      await expect(page.getByRole("heading", { name: /de onde vêm as extensões/i })).toBeVisible();
      await expect(page.getByRole("heading", { name: /instaladas neste servidor/i })).toBeVisible();
    });

    test("o caminho para a tela da empresa existe e chega", async ({ page }) => {
      await page.goto("/admin/extensoes");

      const ponteiro = page.getByTestId("ponteiro-extensoes-da-empresa");
      await expect(ponteiro).toBeVisible();
      await ponteiro.click();
      await expect(page).toHaveURL(/\/app\/extensions/);
    });
  });

  test("administrador de ORGANIZAÇÃO não entra na tela da instalação", async ({ page }) => {
    // Único caso com login fresco (papel outro), então só ele paga a janela do
    // TOTP — e por isso declara teto acima do período do código.
    test.setTimeout(90_000);
    await loginComoAdmin(page, lerCreds());

    await page.goto("/admin/extensoes");
    await expect(
      page.getByTestId("tela-extensoes-da-instalacao"),
      "a tela das extensões da INSTALAÇÃO abriu para um admin de organização",
    ).toHaveCount(0);
    await expect(page).not.toHaveURL(/\/admin\/extensoes/);
  });
});
