import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

import { test, expect, type Page } from "./helpers/test";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager || !c.users?.viewer;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();
const ts = Date.now();
const SOURCE_NAME = `E2E Captação ${ts}`;
const LEAD_NAME = `Beatriz Captada ${ts}`;
const IP_OF_TESTE = "203.0.113.42";

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

test.describe("history of captured leads", () => {
  test.setTimeout(180_000);
  test.use({ actionTimeout: 15_000 });

  test("capture enters, appears on the screen with data/time/origin/IP, and the refusal also", async ({
    page,
    request,
  }) => {
    let sourceId: string | undefined;

    try {
      await login(page, creds.users.manager!.email);
      await page.goto(`${APP_URL}/app/webhooks`);

      await page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.locator("#src-name").fill(SOURCE_NAME);
      const dialog = page.getByRole("dialog");
      for (const i of [0, 1]) {
        await dialog.getByRole("combobox").nth(i).click();
        await page.getByRole("option").first().click();
      }
      const [creation] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/webhook-sources") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create source" }).click(),
      ]);
      expect(creation.ok()).toBeTruthy();
      const body = (await creation.json()) as { data: { id: string; path_token: string } };
      sourceId = body.data.id;
      const urlOfSource = `${APP_URL}/api/v1/webhooks/in/${body.data.path_token}`;

      await page.keyboard.press("Escape");

      const send = await request.post(urlOfSource, {
        headers: {
          "X-Forwarded-For": `${IP_OF_TESTE}, 10.0.0.1`,
          Origin: "https://minha-landing.example",
          "User-Agent": "Mozilla/5.0 (E2E)",
        },
        data: {
          nome: LEAD_NAME,
          telefone: "11955554444",
          email: `beatriz${ts}@exemplo.test`,
          segmento: "Clínica odontológica",
          utm_source: "instagram",
        },
      });
      expect(send.status()).toBe(200);

      const refused = await request.post(urlOfSource, {
        headers: { "X-Forwarded-For": IP_OF_TESTE },
        data: { campo_estranho: "valor qualquer", outro: "coisa" },
      });
      expect(refused.status()).toBe(400);

      await page.goto(`${APP_URL}/app/webhooks`);
      await page.getByRole("tab", { name: "Leads received" }).click();

      const rowOfLead = page.getByRole("row", { name: new RegExp(LEAD_NAME) });
      await expect(rowOfLead).toBeVisible({ timeout: 20_000 });

      await expect(rowOfLead).toContainText(SOURCE_NAME);
      await expect(rowOfLead).toContainText("Became a lead");

      await rowOfLead.getByRole("button", { name: new RegExp(LEAD_NAME) }).click();
      const panel = page.getByRole("dialog");
      await expect(panel).toBeVisible();

      await expect(panel.getByText("Clínica odontológica")).toBeVisible();
      await expect(panel.getByText("11955554444")).toBeVisible();

      await expect(panel.getByText(IP_OF_TESTE)).toBeVisible();
      await expect(panel.getByText("https://minha-landing.example")).toBeVisible();
      await expect(panel.getByText("instagram")).toBeVisible();

      await expect(panel.getByRole("link", { name: /Ver o lead no funil/ })).toBeVisible();

      await page.keyboard.press("Escape");

      await page.getByRole("row", { name: /Não entrou/ }).first().click();
      const panelRefusal = page.getByRole("dialog");
      await expect(panelRefusal).toBeVisible();
      await expect(
        panelRefusal.getByText(/não trazia nome, telefone nem e-mail/i),
      ).toBeVisible();
      await expect(panelRefusal.getByText("campo_estranho")).toBeVisible();
      await page.keyboard.press("Escape");

      await page.getByRole("combobox", { name: "Filter by result" }).click();
      await page.getByRole("option", { name: "Didn't enter" }).click();
      await expect(page.getByRole("row", { name: new RegExp(LEAD_NAME) })).toHaveCount(0);
      await expect(page.getByRole("row", { name: /Não entrou/ }).first()).toBeVisible();
    } finally {
      if (sourceId) {
        await request
          .delete(`${APP_URL}/api/v1/webhook-sources/${sourceId}`)
          .catch(() => undefined);
      }
    }
  });

  test("VIEWER does not reach history — form has PII", async ({ page }) => {
    await login(page, creds.users.viewer!.email);
    await page.goto(`${APP_URL}/app/webhooks`);
    await page.waitForURL(/\/app\/(inbox|403)/);
    expect(page.url()).not.toMatch(/\/app\/webhooks/);
  });
});
