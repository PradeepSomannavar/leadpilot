import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "@playwright/test";




const EVIDENCE = path.join(
  process.cwd(),
  process.env.CANAIS_EVIDENCE_DIR ?? "evidence/channels/phase3a/screen",
);
fs.mkdirSync(EVIDENCE, { recursive: true });

test.describe.configure({ mode: "serial" });

test("the operator accesses the templates through the official channel tab", async ({ page }) => {
  await page.goto("/app/connections?aba=oficial");
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${EVIDENCE}/01-hub-settings.png`, fullPage: true });

  await page.getByRole("tab", { name: /Templates da Meta/i }).click();
  await page.waitForURL(/sub=templates/, { timeout: 20_000 });
  await expect(page.getByTestId("templates-root")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${EVIDENCE}/02-tela-templates.png`, fullPage: true });
});

test("parameters appear derived, with context as label", async ({ page }) => {
  await page.goto("/app/connections?aba=oficial&sub=templates");
  await expect(page.getByTestId("templates-root")).toBeVisible({ timeout: 20_000 });

  const cards = page.getByTestId("template-card");
  await expect(cards.first()).toBeVisible();



  const order = cards.filter({ hasText: "jaspers_market_order_confirmation_v1" });
  await expect(order).toContainText("3 parâmetro(s)");
  await expect(order).toContainText("order number is");

  const image = cards.filter({ hasText: "jaspers_market_image_cta_v1" });
  await expect(image).toContainText("1 parâmetro(s)");
  await expect(image).toContainText("cabeçalho");


  const carousel = cards.filter({ hasText: "jaspers_market_media_carousel_v1" });
  await expect(carousel).toContainText("2 parâmetro(s)");
  await expect(carousel).toContainText("card 2");

  await page.screenshot({ path: `${EVIDENCE}/03-parametros-derivados.png`, fullPage: true });
});

test("the Sync button actually talks to the Graph API", async ({ page }) => {
  await page.goto("/app/connections?aba=oficial&sub=templates");

  const button = page.getByTestId("btn-sync");
  await expect(button).toBeEnabled({ timeout: 20_000 });

  const response = page.waitForResponse(
    (r) => r.url().includes("/api/v1/channels/templates") && r.request().method() === "POST",
    { timeout: 60_000 },
  );
  await button.click();
  const res = await response;
  expect(res.status()).toBe(200);


  await expect(page.getByText(/Sincronizado:/i)).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${EVIDENCE}/04-sync-executado.png`, fullPage: true });
});
