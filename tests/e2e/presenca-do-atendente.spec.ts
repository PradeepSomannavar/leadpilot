import { expect, test } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

test.describe("Sinal de presença do atendente", () => {
  test("com a aba aberta, o sinal sai sozinho — e a Equipe mostra quem está aí", async ({ page }) => {
    const batidas: string[] = [];
    await page.route("**/api/v1/attendants/presence", async (route) => {
      batidas.push(new Date().toISOString());
      await route.continue();
    });

    await loginComoAdmin(page, lerCreds());

    await expect
      .poll(() => batidas.length, {
        message: "nenhuma batida de presença saiu com a aba aberta — o emissor sumiu do AppShell?",
        timeout: 60_000,
      })
      .toBeGreaterThan(0);

    // E o efeito na tela de quem administra: a Equipe diz quem está com a tela
    // aberta. O seletor é o nome da pessoa logada, que o seed garante existir.
    await page.goto("/app/team");

    await page.getByRole("tab", { name: /atendimento|atención|attendance/i }).click();

    const selo = page.getByTestId("presenca").first();
    await expect(selo).toBeVisible({ timeout: 30_000 });
    await expect(selo).toHaveAttribute("data-presente", "sim", { timeout: 30_000 });
  });
});
