import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "@playwright/test";

const EVIDENCE = path.join(process.cwd(), "evidence/channels/connections");
fs.mkdirSync(EVIDENCE, { recursive: true });

test("the two ways to connect live side by side, on the same screen", async ({ page }) => {
  await page.goto("/app/connections");
  await expect(page.getByRole("tab", { name: /Números por QR/i })).toBeVisible();
  await expect(page.getByRole("tab", { name: /API Oficial/i })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/01-abas.png`, fullPage: true });
});

test("the official tab opens the connection and has the Meta templates as a sub-tab", async ({ page }) => {
  await page.goto("/app/connections");
  await page.getByRole("tab", { name: /API Oficial/i }).click();


  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("tab", { name: /Templates da Meta/i })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/02-oficial-conexao.png`, fullPage: true });

  await page.getByRole("tab", { name: /Templates da Meta/i }).click();
  await expect(page.getByRole("tab", { name: /Templates da Meta/i })).toHaveAttribute(
    "data-state",
    "active",
  );
  await page.screenshot({ path: `${EVIDENCE}/03-oficial-templates.png`, fullPage: true });
});

test("the tab is at the URL — pasted link opens where it should", async ({ page }) => {


  await page.goto("/app/connections?aba=oficial&sub=templates");
  await expect(page.getByRole("tab", { name: /Templates da Meta/i })).toHaveAttribute(
    "data-state",
    "active",
  );
});

test("whoever had the old link saved doesn't get 404", async ({ page }) => {
  await page.goto("/app/settings/canal-oficial");
  await page.waitForURL(/\/app\/connections\?aba=oficial/);
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/settings/templates");
  await page.waitForURL(/sub=templates/);
  await expect(page.getByRole("tab", { name: /Templates da Meta/i })).toHaveAttribute(
    "data-state",
    "active",
  );
});

test("the card in Settings takes you to the SAME place, not a second one", async ({ page }) => {
  await page.goto("/app/settings");
  const card = page.getByRole("link", { name: /Canal oficial/i });
  await expect(card).toBeVisible();
  await card.click();
  await page.waitForURL(/\/app\/connections/);
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });
});
