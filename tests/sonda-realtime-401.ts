import { chromium } from "@playwright/test";
import { BASE, login } from "./qa-helpers";

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, "manager");

  let primeira = true;
  await page.route("**/api/v1/auth/realtime-token", async (route) => {
    if (primeira) {
      primeira = false;
      console.info("   → interceptado: devolvendo 401 (sessão 'ainda estabelecendo')");
      await route.fulfill({ status: 401, body: "{}" });
      return;
    }
    await route.continue();
  });

  await page.goto(`${BASE}/app/pipelines/35bf4ac9-c5e0-4f7d-846a-99b1bcc92d69`, {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(4000);
  // O SEGUNDO canal, no mesmo carregamento: abre o dossiê de um card.
  const card = page.locator("[data-rfd-draggable-id]").first();
  await card.locator("button").first().click();
  await page.waitForTimeout(4000);
  console.info('   → BROWSER ABERTO — medindo agora (25s)');
  await page.waitForTimeout(25_000);
  await browser.close();
}
void main();
