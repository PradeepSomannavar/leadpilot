import * as os from "node:os";
import * as path from "node:path";

import { waitForRevealOnLoads, expect, test } from "./helpers/test";

import { readCredentials, loginAsAdmin, loginAsOwner } from "./helpers/login-admin";
import { assertServerOwner } from "./utils/precondicao";

const KEY_OF_TESTE = "re_teste_do_painel_9f3a2b";

test.describe("Installation configuration panel", () => {
  test.beforeAll(async () => {
    await assertServerOwner(readCredentials().users.dono!.email);
  });

  test.describe("as server owner", () => {
    const sessionOfOwner = path.join(os.tmpdir(), `e2e-sessao-dono-${process.pid}.json`);
    test.use({ storageState: sessionOfOwner });

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(90_000);
      const context = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        storageState: undefined,
      });
      context.on("page", waitForRevealOnLoads);
      const page = await context.newPage();
      await loginAsOwner(page, readCredentials());
      await context.storageState({ path: sessionOfOwner });
      await context.close();
    });

    test("the admin mode port is findable without typing URL", async ({ page }) => {
      await page.goto("/app");
      await page.waitForURL(/\/app\//);
      await page.getByRole("button", { name: /menu do usuário/i }).click();

      const port = page.getByTestId("porta-modo-administrador");
      await expect(port, "a porta do modo administrador não aparece no menu").toBeVisible();
      await expect(port).toContainText(/modo administrador/i);
      await expect(port).toContainText(/configurar este servidor/i);

      await port.click();
      await expect(page).toHaveURL(/\/admin/);
    });

    test("the screen tells you what's left instead of pretending it's ready", async ({ page }) => {
      await page.goto("/admin/configuracao");

      await expect(
        page.getByRole("heading", { name: /configuração da instalação/i }),
      ).toBeVisible();

      const firstGroup = page.getByRole("heading", { level: 2 }).first();
      await expect(firstGroup).toHaveText(/e-mail/i);

      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "a chave do serviço externo voltou a aparecer em Credenciais — ela mora em E-mail",
      ).toHaveCount(0);

      const pointer = page.getByTestId("ponteiro-email");
      await expect(
        pointer,
        "sem o ponteiro, quem procura a chave aqui conclui que ela sumiu",
      ).toBeVisible();
      await pointer.click();
      await expect(page).toHaveURL(/\/admin\/email/);
      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "o caminho levou a uma tela que não tem a chave — o ponteiro estaria mentindo",
      ).toBeVisible();
    });

    test("configuring on the screen is valid immediately, and the secret does not return to the browser", async ({
      page,
    }) => {
      await page.goto("/admin/email");

      const field = page.locator("#config-RESEND_API_KEY");
      await field.fill(KEY_OF_TESTE);
      await page.getByTestId("salvar-RESEND_API_KEY").click();

      await expect(page.getByText(/já está valendo/i)).toBeVisible({ timeout: 15_000 });

      await expect(
        page.getByText(/definido aqui nesta tela/i).first(),
        "a tela não passou a declarar a nova origem do valor",
      ).toBeVisible();

      await expect(page.getByText(new RegExp(`••••${KEY_OF_TESTE.slice(-4)}`))).toBeVisible();

      const html = await page.content();
      expect(
        html.includes(KEY_OF_TESTE),
        "o segredo inteiro apareceu no HTML da página — ele nunca deve voltar ao navegador",
      ).toBe(false);
    });

    test("what you can't edit doesn't offer a field — shows why", async ({ page }) => {
      await page.goto("/admin/configuracao");

      await expect(page.getByText(/endereço do banco de dados/i)).toBeVisible();
      await expect(
        page.locator("#config-NEXT_PUBLIC_SUPABASE_URL"),
        "chave de partida não pode ter campo editável",
      ).toHaveCount(0);

      await page
        .getByRole("button", { name: /necessária para o sistema ligar/i })
        .first()
        .click();
      await expect(page.getByText(/trancar a chave dentro do cofre/i)).toBeVisible();
    });

    test("returning to default returns the word to the installation file", async ({ page }) => {
      await page.goto("/admin/email");

      const returnValue = page.getByTestId("voltar-RESEND_API_KEY");
      await expect(returnValue, "sem valor definido na tela não há o que reverter").toBeVisible();
      await returnValue.click();

      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "a tela não recarregou depois de voltar ao padrão",
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByText(/definido aqui nesta tela/i),
        "a origem continuou dizendo que o valor foi definido na tela",
      ).toHaveCount(0, { timeout: 15_000 });
    });

    for (const screen of ["/admin/configuracao", "/admin/email"]) {
      test(`the screen is usable in ${screen}: no side scrolling, no button out of view`, async ({
        page,
      }) => {
        await page.goto(screen);
        await page.setViewportSize({ width: 390, height: 844 });

        const scrollSide = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(scrollSide, "a tela força rolagem horizontal no celular").toBeLessThanOrEqual(1);

        const problems = await page.evaluate(() => {
          const ruins: string[] = [];
          for (const b of Array.from(document.querySelectorAll("button, a[href]"))) {
            const r = b.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            if (r.right > window.innerWidth + 1)
              ruins.push(`fora da vista: ${b.textContent?.trim()}`);
            if (r.height > 0 && r.height < 24) ruins.push(`alvo pequeno: ${b.textContent?.trim()}`);
          }
          return ruins;
        });
        expect(problems, `controles com problema de layout: ${problems.join(" | ")}`).toEqual([]);
      });
    }
  });

  test("ORGANIZATION administrator does not see the door — nor enters by typing the URL", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const creds = readCredentials();
    await loginAsAdmin(page, creds);

    await page.getByRole("button", { name: /menu do usuário/i }).click();
    await expect(
      page.getByTestId("porta-modo-administrador"),
      "a porta do modo administrador VAZOU para um admin de organização",
    ).toHaveCount(0);

    await page.goto("/admin/configuracao");
    await expect(page).not.toHaveURL(/\/admin\/configuracao/);
  });
});
