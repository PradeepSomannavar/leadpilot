import { expect, test } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

test.describe("Attendant presence sign", () => {
  test("with the flap open, the signal comes out on its own — and the Team shows who is there", async ({ page }) => {
    const batidas: string[] = [];
    await page.route("**/api/v1/attendants/presence", async (route) => {
      batidas.push(new Date().toISOString());
      await route.continue();
    });

    await loginAsAdmin(page, readCredentials());

    await expect
      .poll(() => batidas.length, {
        message: "nenhuma batida de presença saiu com a aba aberta — o emissor sumiu do AppShell?",
        timeout: 60_000,
      })
      .toBeGreaterThan(0);

    await page.goto("/app/team");

    await page.getByRole("tab", { name: /atendimento|atención|attendance/i }).click();

    const badge = page.getByTestId("presenca").first();
    await expect(badge).toBeVisible({ timeout: 30_000 });
    await expect(badge).toHaveAttribute("data-presente", "sim", { timeout: 30_000 });
  });
});
