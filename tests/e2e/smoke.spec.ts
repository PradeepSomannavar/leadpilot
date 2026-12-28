import { expect, test } from "@playwright/test";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const DEMO_EMAIL = process.env.E2E_EMAIL ?? "admin@leadpilot.local";
const DEMO_PASSWORD = process.env.E2E_PASSWORD ?? "LeadPilot123!";

test.describe("LeadPilot English smoke suite", () => {
  test("public landing page renders in English", async ({ page }) => {
    await page.goto(`${BASE_URL}/`);
    await expect(page.getByRole("link", { name: "Log in" })).toBeVisible();
    await expect(page.getByText("Support and sales over WhatsApp")).toBeVisible();
  });

  test("login and core English app navigation work", async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel(/email/i).fill(DEMO_EMAIL);
    await page.getByLabel(/password/i).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Log in", exact: true }).click();

    await page.waitForURL(/\/app/, { timeout: 20_000 });

    const routes = [
      "/app/inbox",
      "/app/kanban",
      "/app/contacts",
      "/app/ai/agents",
      "/app/connections",
      "/app/settings",
    ];
    for (const route of routes) {
      const res = await page.goto(`${BASE_URL}${route}`);
      expect(res?.status(), `Route ${route} returned ${res?.status()}`).toBeLessThan(400);
      await expect(page.locator("body")).not.toContainText("404 — Page not found");
    }
  });
});
