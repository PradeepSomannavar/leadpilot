import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const AGENT_PATH = path.join(process.cwd(), ".e2e-agente-mcp.json");
const SAIDA = path.join(process.cwd(), "evidence", "ai-360-w4");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}
const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
const ts = Date.now();

async function login(page: Page): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.getByLabel(/e-?mail/i).fill(creds.users.manager!.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function radiografia(page: Page, label: string): Promise<void> {
  const h1 = await page
    .getByRole("heading", { level: 1 })
    .first()
    .textContent()
    .catch(() => null);
  const body = (await page.locator("main, body").first().innerText().catch(() => "")) ?? "";
  const buttons = await page.getByRole("button").allTextContents();
  console.info(`[QA] ${label} · h1="${(h1 ?? "(sem h1)").trim()}"`);
  console.info(`[QA] ${label} · botões: ${buttons.filter(Boolean).slice(0, 8).join(" | ") || "(nenhum)"}`);
  console.info(`[QA] ${label} · primeiros 220 chars: ${body.replace(/\s+/g, " ").slice(0, 220)}`);
}

test.describe("QA — the W4 screens that no one opened", () => {
  test("ready answers: the user creates one ON THE SCREEN", async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(SAIDA, { recursive: true });
    await login(page);

    await page.goto(`${APP_URL}/app/templates`);
    await page.waitForLoadState("networkidle");
    await radiografia(page, "/app/templates");
    await page.screenshot({ path: path.join(SAIDA, "qa-tela-templates.png"), fullPage: true });

    const create = page
      .getByRole("button", { name: /nov[ao]|criar|adicionar/i })
      .first();
    const hasButton = (await create.count()) > 0;
    console.info(`[QA] /app/templates · dá para criar pela tela? ${hasButton ? "SIM" : "NÃO"}`);
    expect(hasButton, "sem caminho de criação, a tela nasce vazia e sem saída").toBe(true);

    await create.click();
    const titulo = `Resposta QA ${ts}`;
    await page.getByLabel(/t[íi]tulo/i).first().fill(titulo);
    await page.getByLabel(/mensagem|texto|corpo/i).first().fill(
      "Olá {{nome}}, recebemos seu contato e retornamos em breve.",
    );
    await page.screenshot({
      path: path.join(SAIDA, "qa-tela-templates-criando.png"),
      fullPage: true,
    });

    await page.getByRole("button", { name: /salvar|criar|adicionar/i }).last().click();
    await expect(page.getByText(titulo, { exact: false }).first()).toBeVisible({ timeout: 15_000 });
    console.info(`[QA] /app/templates · resposta criada pela interface e visível na lista`);
    await page.screenshot({ path: path.join(SAIDA, "qa-tela-templates-criada.png"), fullPage: true });
  });

  test("settings/templates: what is this second port", async ({ page }) => {
    test.setTimeout(120_000);
    await login(page);
    await page.goto(`${APP_URL}/app/settings/templates`);
    await page.waitForLoadState("networkidle");
    console.info(`[QA] /app/settings/templates · URL final: ${page.url()}`);
    await radiografia(page, "/app/settings/templates");
    await page.screenshot({
      path: path.join(SAIDA, "qa-tela-settings-templates.png"),
      fullPage: true,
    });
  });

  test("history: can the owner find what the assistant changed?", async ({ page }) => {
    test.setTimeout(240_000);
    await login(page);

    execFileSync("npx", ["tsx", "scripts/seed-e2e-agente-mcp.ts"], { stdio: "pipe" });
    const { bearer } = JSON.parse(fs.readFileSync(AGENT_PATH, "utf8")) as { bearer: string };
    const pipelines = await page.request.get(`${APP_URL}/api/v1/pipelines`);
    const pipelineId = ((await pipelines.json()) as { data?: Array<{ id: string }> }).data?.[0]?.id;

    console.info(`[QA] funil alvo: ${pipelineId ?? "(NENHUM — /api/v1/pipelines não devolveu id)"}`);

    const creation = await page.request.post(`${APP_URL}/api/mcp`, {
      headers: { authorization: `Bearer ${bearer}`, accept: "application/json, text/event-stream" },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "crm_create_stage",
          arguments: { pipeline_id: pipelineId, name: `Etapa QA audit ${ts}` },
        },
      },
    });
    const bodyMcp = await creation.text();
    console.info(`[QA] assistente criou etapa → HTTP ${creation.status()}`);
    console.info(`[QA] corpo da resposta MCP: ${bodyMcp.replace(/\s+/g, " ").slice(0, 500)}`);

    await page.goto(`${APP_URL}/app/audit`);
    await page.waitForLoadState("networkidle");
    await radiografia(page, "/app/audit");
    await page.screenshot({ path: path.join(SAIDA, "qa-tela-audit.png"), fullPage: true });

    const body = await page.locator("body").innerText();
    const thinksAction = body.includes("pipeline.stage_created");
    const thinksName = body.includes(`Etapa QA audit ${ts}`);
    console.info(`[QA] /app/audit · encontra a AÇÃO (pipeline.stage_created)? ${thinksAction ? "SIM" : "NÃO"}`);
    console.info(`[QA] /app/audit · encontra O QUE MUDOU (nome da etapa)? ${thinksName ? "SIM" : "NÃO"}`);
    console.info(
      `[QA] /app/audit · a linha diz que foi o ASSISTENTE? ${/assistente|ai_agent|agente/i.test(body) ? "SIM" : "NÃO"}`,
    );
  });
});
