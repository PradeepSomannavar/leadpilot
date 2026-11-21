import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

import { test, expect, type Page, type Locator, type APIRequestContext } from "./helpers/test";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  execFileSync("npx", ["tsx", "scripts/seed-e2e-numero-conectado.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

function internalSecret(): string {
  const s = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!s) throw new Error("INTERNAL_SECRET não encontrado no ambiente de teste");
  return s;
}

const creds = loadCreds();
const ts = Date.now();
const SOURCE_NAME = `E2E Verdade ${ts}`;
const RULE_NAME = `E2E Abordar ${ts}`;
const LEAD_NAME = `Carlos Verdade ${ts}`;

function cardDe(locator: Locator): Locator {
  return locator.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]",
  );
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function drenar(request: APIRequestContext, page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const r = await request.post(`${APP_URL}/api/v1/cron/event-log-drain`, {
      headers: { Authorization: `Bearer ${internalSecret()}` },
      timeout: 60_000,
    });
    expect(r.ok()).toBeTruthy();
    await page.waitForTimeout(700);
  }
}

test.describe("a automação conta o que aconteceu de verdade", () => {
  test.setTimeout(180_000);
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(() => {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-numero-conectado.ts"], { stdio: "inherit" });
  });

  test("envio que morre aparece como FALHOU, com a razão — nunca como sucesso", async ({
    page,
    request,
  }) => {
    let sourceId: string | undefined;
    let ruleId: string | undefined;

    try {
      await login(page, creds.users.manager!.email);
      await page.goto(`${APP_URL}/app/webhooks`);

      // ── A fonte ──────────────────────────────────────────────────────────
      await page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ }).click();
      await page.locator("#src-name").fill(SOURCE_NAME);
      const dialog = page.getByRole("dialog");
      for (const i of [0, 1]) {
        await dialog.getByRole("combobox").nth(i).click();
        await page.getByRole("option").first().click();
      }
      const [criacao] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/webhook-sources") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create source" }).click(),
      ]);
      const fonte = (await criacao.json()) as { data: { id: string; path_token: string } };
      sourceId = fonte.data.id;
      await page.keyboard.press("Escape");

      // ── A automação, montada pela TELA, igual à do relato ────────────────
      await page.getByRole("tab", { name: "Automations" }).click();
      await page.getByRole("button", { name: /Nova automação/ }).click();
      await page.locator("#rule-name").fill(RULE_NAME);

      const editor = page.getByRole("dialog");
      // QUANDO: contato novo por webhook
      await editor.getByRole("combobox").first().click();
      await page.getByRole("option", { name: /contato novo \(webhook\)/i }).click();

      // ENTÃO: enviar mensagem no WhatsApp
      await editor.getByRole("combobox").filter({ hasText: "Add action" }).click();
      await page.getByRole("option", { name: "Send WhatsApp message" }).click();

      const seletorDeNumero = editor.getByRole("combobox").filter({ hasText: /Escolha o número/ });
      await seletorDeNumero.click();

      const numeros = page.locator('[role="option"]:not([aria-disabled="true"])');
      await expect(
        numeros.first(),
        "nenhum número de WhatsApp WORKING — rode scripts/seed-e2e-numero-conectado.ts",
      ).toBeVisible({ timeout: 10_000 });
      await numeros.first().click();

      await editor.locator("textarea").fill(`Olá {{nome}}, vi que você se cadastrou.`);

      const [salvo] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/automation-rules") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create automation" }).click(),
      ]);
      expect(salvo.ok()).toBeTruthy();
      ruleId = ((await salvo.json()) as { data: { id: string } }).data.id;

      // Liga a regra (nasce pausada, por desenho).
      await page.getByLabel(new RegExp(`Ligar ${RULE_NAME}`)).click();
      await expect(page.getByText("Automation turned on.")).toBeVisible({ timeout: 15_000 });

      // ── O lead entra pelo formulário ─────────────────────────────────────
      const envio = await request.post(
        `${APP_URL}/api/v1/webhooks/in/${fonte.data.path_token}`,
        { data: { nome: LEAD_NAME, telefone: "11933332222" } },
      );
      expect(envio.status()).toBe(200);

      let execucoes = 0;
      for (let tentativa = 0; tentativa < 10 && execucoes === 0; tentativa++) {
        await drenar(request, page);
        const resposta = await page.request.get(
          `${APP_URL}/api/v1/automation-rules/runs?limit=50`,
        );
        expect(resposta.ok()).toBeTruthy();
        const corpo = (await resposta.json()) as {
          data: Array<{ automation_rules: { name: string } | null }>;
        };
        execucoes = corpo.data.filter((r) => r.automation_rules?.name === RULE_NAME).length;
      }
      expect(
        execucoes,
        "a automação não registrou execução nenhuma — a regra não rodou",
      ).toBeGreaterThan(0);

      // ── A TELA: o que a aba Atividade diz ────────────────────────────────
      await page.getByRole("tab", { name: "Activity" }).click();
      const cartao = cardDe(page.getByText(RULE_NAME, { exact: true }).first());
      await expect(
        page.getByText(RULE_NAME, { exact: true }).first(),
        "a execução existe no banco mas a aba Atividade não a mostra",
      ).toBeVisible({ timeout: 20_000 });

      await expect(cartao.getByText("Success")).toHaveCount(0);
      await expect(
        cartao.getByText("Waiting to send"),
        "o envio foi ADIADO (janela de envio fechada), não tentado — a janela do rig deveria estar aberta 0h-24h pelo seed",
      ).toHaveCount(0);
      await expect(cartao.getByText("Failed").first()).toBeVisible();

      // E tem que dizer o QUE conferir, em português — não `waha_error`.
      await expect(
        cartao.getByText(/serviço de WhatsApp|não está conectado/i).first(),
      ).toBeVisible();
    } finally {
      if (ruleId) {
        await page.request
          .delete(`${APP_URL}/api/v1/automation-rules/${ruleId}`)
          .catch(() => undefined);
      }
      if (sourceId) {
        await page.request
          .delete(`${APP_URL}/api/v1/webhook-sources/${sourceId}`)
          .catch(() => undefined);
      }
    }
  });

  test("a ação 'Mensagem escrita pela IA' aparece no ENTÃO e pede agente, número e contexto", async ({
    page,
  }) => {
    // A configuração é o produto aqui: se a tela não deixa escrever o contexto,
    // a feature inteira vira "manda um JSON e reza".
    await login(page, creds.users.manager!.email);
    await page.goto(`${APP_URL}/app/webhooks`);
    await page.getByRole("tab", { name: "Automations" }).click();
    await page.getByRole("button", { name: /Nova automação/ }).click();

    const editor = page.getByRole("dialog");
    await editor.getByRole("combobox").first().click();
    await page.getByRole("option", { name: /contato novo \(webhook\)/i }).click();

    await editor.getByRole("combobox").filter({ hasText: "Add action" }).click();
    await page.getByRole("option", { name: "Message written by the AI" }).click();

    // Os três campos, na ordem em que a decisão acontece.
    await expect(editor.getByText("Which agent writes")).toBeVisible();
    await expect(editor.getByText("WhatsApp number")).toBeVisible();
    await expect(editor.getByText("What the AI should do with the data")).toBeVisible();

    // O campo de contexto é editável e aceita a instrução do dono do negócio.
    const contexto = editor.locator("#ai-instruction");
    await contexto.fill("Agradeça citando o segmento e pergunte o melhor horário.");
    await expect(contexto).toHaveValue(/Agradeça citando o segmento/);

    // E a tela diz o que o agente já sabe — para a pessoa não repetir isso na
    // instrução, que é o erro que todo mundo comete na primeira vez.
    await expect(editor.getByText(/já sabe que é a PRIMEIRA mensagem/i)).toBeVisible();

    await page.keyboard.press("Escape");
  });
});
