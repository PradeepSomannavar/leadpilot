import * as fs from "node:fs";
import * as path from "node:path";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";
import { expect, test, type Page } from "./helpers/test";

const EVIDENCE = path.join(process.cwd(), "evidence/notificacoes-tela-bloqueada");

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function loginHowAttendant(page: Page): Promise<void> {
  const creds = readCredentials();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.agent!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

test.describe("Notifications — what appears when your phone is locked", () => {
  test.describe.configure({ timeout: 120_000 });

  test("the admin sees the pattern, chooses to hide everything and the choice is recorded", async ({ page }) => {
    await loginAsAdmin(page, readCredentials());
    await page.goto("/app/settings/notifications");

    const section = page.getByTestId("tela-bloqueada");
    await expect(section).toBeVisible();
    try {
      await expect(page.getByTestId("tela-bloqueada-nome")).toBeChecked();
      await expect(page.getByTestId("tela-bloqueada-oculto")).toBeEnabled();

      await page.getByTestId("tela-bloqueada-oculto").check();
      await expect(page.getByText("Saved", { exact: true })).toBeVisible();

      await page.reload();
      await expect(page.getByTestId("tela-bloqueada-oculto")).toBeChecked();
      await capture(page, "01-admin-escolheu-esconder-tudo");
    } finally {
      await page.goto("/app/settings/notifications");
      const padrao = page.getByTestId("tela-bloqueada-nome");
      if (!(await padrao.isChecked())) {
        await padrao.check();
        await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
      }
    }
  });

  test("anyone who is not an admin sees the choice in effect and does not change", async ({ page }) => {
    await loginHowAttendant(page);
    await page.goto("/app/settings/notifications");

    await expect(page.getByTestId("tela-bloqueada")).toBeVisible();
    for (const option of ["oculto", "nome", "nome_e_previa"]) {
      await expect(page.getByTestId(`tela-bloqueada-${option}`)).toBeDisabled();
    }
    await expect(page.getByText("An administrator decides.")).toBeVisible();
    await capture(page, "02-atendente-so-le");
  });
});
