import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  org_id: string;
  password: string;
  users: Record<string, { email: string }>;
  nascimento?: { webhook_token: string; session_name: string; pipeline_default_id: string };
}

function readCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.users?.manager) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  if (!c.nascimento?.webhook_token) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-nascimento-do-lead.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

const creds = readCreds();

const suffix = String(process.pid).padStart(6, "0").slice(-6);
const PHONE = `55319${suffix}`;
const NAME = `Cliente Nascimento ${suffix}`;

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

async function sendMessage(page: Page, text: string, id: string): Promise<number> {
  const r = await page.request.post(`/api/v1/webhooks/waha/${creds.nascimento!.webhook_token}`, {
    data: {
      event: "message",
      session: creds.nascimento!.session_name,
      payload: {
        id,
        from: `${PHONE}@c.us`,
        fromMe: false,
        body: text,
        timestamp: Math.floor(Date.now() / 1000),
        _data: { notifyName: NAME },
      },
    },
  });
  return r.status();
}

test.describe("the conversation becomes a lead", () => {
  test("message from someone who has never written becomes a card in the entry funnel", async ({ page }) => {
    const status = await sendMessage(page, "Oi, vi o anúncio de vocês. Como funciona?", `e2e-nasc-${suffix}-1`);
    expect(status, "o webhook precisa ACEITAR — 4xx aqui e o resto do teste mede o vazio").toBe(200);

    await login(page);
    await page.goto(`/app/pipelines/${creds.nascimento!.pipeline_default_id}`);

    const card = page.getByText(NAME, { exact: false }).first();
    await expect(card, "o card tem de aparecer no quadro do funil de entrada").toBeVisible({
      timeout: 20_000,
    });

    await expect(page.getByText(/@c\.us|@lid/)).toHaveCount(0);

    await page.screenshot({ path: "evidence/spec-17/card-nascido-of-the-conversation.png", fullPage: true });
  });

  test("the timeline explains where the card came from", async ({ page }) => {
    await login(page);
    await page.goto(`/app/pipelines/${creds.nascimento!.pipeline_default_id}`);

    await page.getByText(NAME, { exact: false }).first().click();

    await expect(page.getByText(/entrou no funil/i).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/primeira mensagem recebida no whatsapp/i).first()).toBeVisible();
  });

  test("the second message from the same contact DOES NOT open a second card", async ({ page }) => {
    const status = await sendMessage(page, "Ainda estou aguardando, pode me ajudar?", `e2e-nasc-${suffix}-2`);
    expect(status).toBe(200);

    await login(page);
    await page.goto(`/app/pipelines/${creds.nascimento!.pipeline_default_id}`);

    await expect(page.getByText(NAME, { exact: false }).first()).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByText(NAME, { exact: false }),
      "duas mensagens, um card",
    ).toHaveCount(1);
  });
});
