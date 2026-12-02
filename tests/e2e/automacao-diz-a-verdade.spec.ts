import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

import { test, expect, type Page, type Locator, type APIRequestContext } from "./helpers/test";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const APPURL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");

interface credentials {
  password: string;
  users: Record<string, { email: string }>;
}

function loadcredentials(): credentials {
  if (!fs.existsSync(CREDSPATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  execFileSync("npx", ["tsx", "scripts/seed-e2e-numero-conectado.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
}

function internalSecret(): string {
  const s = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!s) throw new Error("INTERNAL_SECRET não encontrado no ambiente de teste");
  return s;
}

const credentialsLocal1 = loadcredentials();
const ts = Date.now();
const SOURCENAME = `E2E Verdade ${ts}`;
const RULENAME = `E2E Abordar ${ts}`;
const LEADNAME = `Carlos Verdade ${ts}`;

function cardOf(locator: Locator): Locator {
  return locator.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]",
  );
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APPURL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function drenar(request: APIRequestContext, page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const r = await request.post(`${APPURL}/api/v1/cron/event-log-drain`, {
      headers: { Authorization: `Bearer ${internalSecret()}` },
      timeout: 60_000,
    });
    expect(r.ok()).toBeTruthy();
    await page.waitForTimeout(700);
  }
}

test.describe("automation tells what really happened", () => {
  test.setTimeout(180_000);
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(() => {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-numero-conectado.ts"], { stdio: "inherit" });
  });

  test("sending that dies appears as FAILED, with the reason — never as success", async ({
    page,
    request,
  }) => {
    let sourceId: string | undefined;
    let ruleId: string | undefined;

    try {
      await login(page, credentialsLocal1.users.manager!.email);
      await page.goto(`${APPURL}/app/webhooks`);

      await page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ }).click();
      await page.locator("#src-name").fill(SOURCENAME);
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
      const source = (await creation.json()) as { data: { id: string; path_token: string } };
      sourceId = source.data.id;
      await page.keyboard.press("Escape");

      await page.getByRole("tab", { name: "Automations" }).click();
      await page.getByRole("button", { name: /Nova automação/ }).click();
      await page.locator("#rule-name").fill(RULENAME);

      const editor = page.getByRole("dialog");
      await editor.getByRole("combobox").first().click();
      await page.getByRole("option", { name: /contato novo \(webhook\)/i }).click();

      await editor.getByRole("combobox").filter({ hasText: "Add action" }).click();
      await page.getByRole("option", { name: "Send WhatsApp message" }).click();

      const selectorOfNumber = editor.getByRole("combobox").filter({ hasText: /Escolha o número/ });
      await selectorOfNumber.click();

      const numbers = page.locator('[role="option"]:not([aria-disabled="true"])');
      await expect(
        numbers.first(),
        "nenhum número de WhatsApp WORKING — rode scripts/seed-e2e-numero-conectado.ts",
      ).toBeVisible({ timeout: 10_000 });
      await numbers.first().click();

      await editor.locator("textarea").fill(`Olá {{nome}}, vi que você se cadastrou.`);

      const [saved] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/automation-rules") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create automation" }).click(),
      ]);
      expect(saved.ok()).toBeTruthy();
      ruleId = ((await saved.json()) as { data: { id: string } }).data.id;

      await page.getByLabel(new RegExp(`Ligar ${RULENAME}`)).click();
      await expect(page.getByText("Automation turned on.")).toBeVisible({ timeout: 15_000 });

      const send = await request.post(
        `${APPURL}/api/v1/webhooks/in/${source.data.path_token}`,
        { data: { nome: LEADNAME, telefone: "11933332222" } },
      );
      expect(send.status()).toBe(200);

      let executions = 0;
      for (let attempt = 0; attempt < 10 && executions === 0; attempt++) {
        await drenar(request, page);
        const response = await page.request.get(
          `${APPURL}/api/v1/automation-rules/runs?limit=50`,
        );
        expect(response.ok()).toBeTruthy();
        const body = (await response.json()) as {
          data: Array<{ automation_rules: { name: string } | null }>;
        };
        executions = body.data.filter((r) => r.automation_rules?.name === RULENAME).length;
      }
      expect(
        executions,
        "a automação não registrou execução nenhuma — a regra não rodou",
      ).toBeGreaterThan(0);

      await page.getByRole("tab", { name: "Activity" }).click();
      const card = cardOf(page.getByText(RULENAME, { exact: true }).first());
      await expect(
        page.getByText(RULENAME, { exact: true }).first(),
        "a execução existe no banco mas a aba Atividade não a mostra",
      ).toBeVisible({ timeout: 20_000 });

      await expect(card.getByText("Success")).toHaveCount(0);
      await expect(
        card.getByText("Waiting to send"),
        "o envio foi ADIADO (janela de envio fechada), não tentado — a janela do rig deveria estar aberta 0h-24h pelo seed",
      ).toHaveCount(0);
      await expect(card.getByText("Failed").first()).toBeVisible();

      await expect(
        card.getByText(/serviço de WhatsApp|não está conectado/i).first(),
      ).toBeVisible();
    } finally {
      if (ruleId) {
        await page.request
          .delete(`${APPURL}/api/v1/automation-rules/${ruleId}`)
          .catch(() => undefined);
      }
      if (sourceId) {
        await page.request
          .delete(`${APPURL}/api/v1/webhook-sources/${sourceId}`)
          .catch(() => undefined);
      }
    }
  });

  test("the action 'Message written by AI' appears in THEN and asks for agent, number and context", async ({
    page,
  }) => {
    await login(page, credentialsLocal1.users.manager!.email);
    await page.goto(`${APPURL}/app/webhooks`);
    await page.getByRole("tab", { name: "Automations" }).click();
    await page.getByRole("button", { name: /Nova automação/ }).click();

    const editor = page.getByRole("dialog");
    await editor.getByRole("combobox").first().click();
    await page.getByRole("option", { name: /contato novo \(webhook\)/i }).click();

    await editor.getByRole("combobox").filter({ hasText: "Add action" }).click();
    await page.getByRole("option", { name: "Message written by the AI" }).click();

    await expect(editor.getByText("Which agent writes")).toBeVisible();
    await expect(editor.getByText("WhatsApp number")).toBeVisible();
    await expect(editor.getByText("What the AI should do with the data")).toBeVisible();

    const context = editor.locator("#ai-instruction");
    await context.fill("Agradeça citando o segmento e pergunte o melhor horário.");
    await expect(context).toHaveValue(/Agradeça citando o segmento/);

    await expect(editor.getByText(/já sabe que é a PRIMEIRA mensagem/i)).toBeVisible();

    await page.keyboard.press("Escape");
  });
});
