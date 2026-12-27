import { test, expect } from "./helpers/test";

test.describe("error pages", () => {
  test("/404 renders PT-BR copy", async ({ page }) => {
    const res = await page.goto("/404");
    expect([200, 404]).toContain(res?.status() ?? 0);
    await expect(page.getByText(/não encontrada/i)).toBeVisible();
  });

  test("/403 renders without permission", async ({ page }) => {
    await page.goto("/403");
    await expect(page.getByText(/sem permissão/i)).toBeVisible();
  });

  test("/500 renders internal error", async ({ page }) => {
    await page.goto("/500");
    await expect(page.getByText(/erro interno/i)).toBeVisible();
  });

  test("/503 maintenance renders", async ({ page }) => {
    await page.goto("/503");
    await expect(page.getByText(/manutenção/i)).toBeVisible();
  });
});

test.describe("legal documents", () => {
  test("/legal/terms opens WITHOUT a session — that's what the onboarding acceptance link says", async ({ page }) => {
    const res = await page.goto("/legal/terms");
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe("/legal/terms");
    await expect(page.getByRole("heading", { name: /termos de uso/i })).toBeVisible();
  });

  test("/legal/privacy opens WITHOUT a session and names the person responsible", async ({ page }) => {
    const res = await page.goto("/legal/privacy");
    expect(res?.status()).toBe(200);
    expect(new URL(page.url()).pathname).toBe("/legal/privacy");
    await expect(page.getByRole("heading", { name: /política de privacidade/i })).toBeVisible();
    await expect(page.getByText(/operador desta instalação/i).first()).toBeVisible();
  });

  test("/legal's neighbor remains closed — the release belongs to both, not the prefix", async ({
    page,
  }) => {
    await page.goto("/legal/qualquer-outra");
    await expect(page).toHaveURL(/\/login/);
  });
});
