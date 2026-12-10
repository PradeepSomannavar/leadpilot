import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "@playwright/test";

import { readCredentials, loginAdmin } from "./_login";

test.use({ storageState: { cookies: [], origins: [] } });


const EVIDENCE = path.join(
  process.cwd(),
  process.env.CANAIS_EVIDENCE_DIR ?? "evidence/channels/baseline",
);
fs.mkdirSync(EVIDENCE, { recursive: true });


const creds = readCredentials();


function envLocal(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(path.join(process.cwd(), ".env.local"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]!] = m[2]!.replace(/^"(.*)"$/, "$1");
  }
  return out;
}

test.beforeAll(async () => {
  const env = envLocal();
  const svc = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
  const { error } = await svc
    .from("organizations")
    .update({ onboarded_at: new Date().toISOString() } as never)
    .eq("id", creds.org_id)
    .is("onboarded_at", null);
  if (error) throw new Error(`não consegui marcar a org como onboardada: ${error.message}`);
});


async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(EVIDENCE, name), fullPage: true });
}


async function loginManager(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//, { timeout: 30_000 });
}

test.describe.configure({ mode: "serial" });

test.describe("WAHA journey — channel seam baseline", () => {
  test("1-2: login and WhatsApp connect screen", async ({ page }) => {
    await loginAdmin(page);
    await expect(page.locator("main").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1_500);
    await shot(page, "01-login.png");



    await page.goto("/app/connections");
    await expect(page.locator("main").first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(5_000);
    await shot(page, "02-qr.png");
  });

  test("3-5: inbox, send text and send audio", async ({ page }) => {
    await loginManager(page);
    await page.goto("/app/inbox");
    await expect(page.getByRole("tab", { name: /Todas/ })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("tab", { name: /Todas/ }).click();


    const conversation = page.getByText(/Cliente Radar E2E/i).first();
    await expect(conversation).toBeVisible({ timeout: 30_000 });
    await conversation.click();
    await expect(page.getByLabel("Message")).toBeVisible({ timeout: 30_000 });
    await shot(page, "03-inbox.png");

    const text = `baseline canais ${new Date().toISOString().slice(11, 19)}`;
    await page.getByLabel("Message").fill(text);
    await page.getByRole("button", { name: "Send", exact: true }).click();


    await expect(page.getByText(text)).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(3_000);
    await shot(page, "04-texto-enviado.png");


    await page.getByRole("button", { name: "Record audio" }).click();
    await page.waitForTimeout(2_500);
    await page.getByRole("button", { name: "Send audio" }).click();
    await page.waitForTimeout(6_000);
    await shot(page, "05-audio-enviado.png");
  });

  test("6-7: reminder (follow-up) and Risk Radar", async ({ page }) => {
    await loginManager(page);
    await page.goto("/app/inbox");
    await page.getByRole("tab", { name: /Todas/ }).click();
    await page.getByText(/Cliente Radar E2E/i).first().click();
    await expect(page.getByLabel("Message")).toBeVisible({ timeout: 30_000 });

    const remember = page.getByRole("button", { name: /Lembrar|Lembrete ativo/ });
    await expect(remember).toBeVisible({ timeout: 30_000 });
    await remember.click();
    const option = page.getByRole("menuitem").first();
    await expect(option).toBeVisible({ timeout: 15_000 });
    await option.click();
    await page.waitForTimeout(3_000);
    await shot(page, "06-followup.png");

    await page.goto("/app/radar");
    await expect(page.getByRole("heading", { name: /radar/i }).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.waitForTimeout(3_000);
    await shot(page, "07-radar.png");
  });
});
