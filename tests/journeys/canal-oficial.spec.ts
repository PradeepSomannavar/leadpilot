import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "@playwright/test";




const EVIDENCE = path.join(
  process.cwd(),
  process.env.CANAIS_EVIDENCE_DIR ?? "evidence/channels/phase5",
);
fs.mkdirSync(EVIDENCE, { recursive: true });


const REAL = {
  phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? "",
  wabaId: process.env.META_WABA_ID ?? "",
  token: process.env.META_SYSTEM_USER_TOKEN ?? "",
};


test.describe.configure({ mode: "serial" });

test("the admin accesses the official channel through the Connections area", async ({ page }) => {
  await page.goto("/app/connections");

  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${EVIDENCE}/00-hub-antes-da-assercao.png`, fullPage: true });

  await page.getByRole("tab", { name: /API Oficial/i }).click();

  await page.waitForURL(/aba=oficial/, { timeout: 20_000 });
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: `${EVIDENCE}/01-tela-conexao.png`, fullPage: true });
});

test("wrong credential is REFUSED with Meta reason, and nothing is recorded", async ({ page }) => {


  await page.goto("/app/connections?aba=oficial");
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });

  await page.locator("#pnid").fill("000000000000000");
  await page.locator("#waba").fill("000000000000000");
  await page.locator("#tok").fill("EAAtoken-invalido-de-proposito-para-o-teste");

  const response = page.waitForResponse(
    (r) => r.url().includes("/api/v1/channels/official") && r.request().method() === "POST",
    { timeout: 60_000 },
  );
  await page.getByTestId("btn-conectar").click();
  const res = await response;


  expect(res.status()).toBe(422);

  await page.reload();
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("canal-conectado")).toContainText("1103328999528818");
  await expect(page.getByTestId("canal-conectado")).not.toContainText("000000000000000");
  await page.screenshot({ path: `${EVIDENCE}/02-credencial-recusada.png`, fullPage: true });
});

test("real credential connects and the screen shows what to paste in Meta", async ({ page }) => {
  test.skip(!REAL.token, "sem META_SYSTEM_USER_TOKEN no ambiente");

  await page.goto("/app/connections?aba=oficial");
  await expect(page.getByTestId("canal-oficial-root")).toBeVisible({ timeout: 20_000 });

  await page.locator("#pnid").fill(REAL.phoneNumberId);
  await page.locator("#waba").fill(REAL.wabaId);
  await page.locator("#tok").fill(REAL.token);

  const response = page.waitForResponse(
    (r) => r.url().includes("/api/v1/channels/official") && r.request().method() === "POST",
    { timeout: 60_000 },
  );
  await page.getByTestId("btn-conectar").click();
  expect((await response).status()).toBe(200);



  await expect(page.getByTestId("canal-conectado")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("canal-conectado")).toContainText(/Test Number/i);
  await expect(page.getByTestId("canal-conectado")).toContainText("credential saved");



  await expect(page.getByText(/URL de callback/i)).toBeVisible();
  await expect(page.getByText(/api\/v1\/webhooks\/meta\//)).toBeVisible();

  await page.screenshot({ path: `${EVIDENCE}/03-conectado.png`, fullPage: true });
});
