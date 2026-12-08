import { test, expect } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

let creds = readCredentials();

test.describe("AI access keys", () => {
  test.setTimeout(60_000);

  test("[P0] invalid key becomes a readable phrase, and the screen tells you where to get another one", async ({ page }) => {
    creds = await loginAsAdmin(page, creds);
    await page.goto("/app/ai/credentials");

    const label = `E2E ${Date.now()}`;
    await page.getByRole("button", { name: /adicionar credencial/i }).first().click();

    const dialog = page.getByRole("dialog");

    await expect(page.getByText(/padrão recomendado para conversar/)).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Where to get the key" })).toHaveAttribute(
      "href",
      /console\.anthropic\.com/,
    );
    await expect(page.locator("#cred-key")).toHaveAttribute("placeholder", "sk-ant-…");

    await page.locator("#cred-label").fill(label);
    await page.locator("#cred-key").fill("sk-ant-c••••••••••••••••••••••••");
    await page.getByRole("button", { name: /salvar e validar/i }).click();

    const card = page.locator("li", { hasText: label });
    await expect(card).toBeVisible();

    await expect(async () => {
      await page.reload();
      await expect(
        page.locator("li", { hasText: label }).getByText(/recusou a chave|Não foi possível falar com o provedor/),
      ).toBeVisible();
    }).toPass({ timeout: 15_000 });

    await expect(card.getByText(/^auth_failed_401$|^network_error$/)).toHaveCount(0);

    const templates = await card.locator("dd").first().innerText();
    expect(templates).toMatch(/^(\d+|—)$/);

    await card.getByRole("button", { name: /excluir credencial/i }).click();
    await page.getByRole("button", { name: /^remover$/i }).click();
    await expect(card).toHaveCount(0);

    await page.screenshot({ path: "evidence/credenciais-de-ia.png", fullPage: true });
  });
});
