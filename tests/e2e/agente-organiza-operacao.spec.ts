import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";

import { test, expect, type Locator, type Page } from "./helpers/test";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const APPURL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const AGENTEPATH = path.join(process.cwd(), ".e2e-agente-mcp.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "ia-360-w4");

interface credentials {
  password: string;
  users: Record<string, { email: string }>;
}
interface TokenDoagent {
  organization_id: string;
  token_id: string;
  bearer: string;
}

function loadcredentials(): credentials {
  if (!fs.existsSync(CREDSPATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
}

function tokenDoagent(): TokenDoagent {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-agente-mcp.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(AGENTEPATH, "utf8")) as TokenDoagent;
}

function internalSecret(): string {
  const envOfTeste = carregarEnvLocal();
  const secret = envOfTeste.INTERNAL_SECRET;
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado em .env.local");
  return secret;
}

const credentialsLocal1 = loadcredentials();
const ts = Date.now();
const stage = `Retorno do agente ${ts}`;
const rule = `Regra do agente ${ts}`;
const source = `Entrada do agente ${ts}`;

async function agentCalls(
  bearer: string,
  tool: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(`${APPURL}/api/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Math.floor(Math.random() * 1e6),
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MCP ${tool} → HTTP ${res.status}: ${text.slice(0, 400)}`);

  const lineDedata = text.split("\n").find((l) => l.startsWith("data:"));
  const json = JSON.parse(lineDedata ? lineDedata.slice(5).trim() : text);

  if (json.error) throw new Error(`MCP ${tool} → ${JSON.stringify(json.error)}`);
  const content = json.result?.content?.[0]?.text;
  if (json.result?.isError) throw new Error(`MCP ${tool} devolveu erro: ${content}`);
  return content ? (JSON.parse(content) as Record<string, unknown>) : {};
}

function cardOf(locator: Locator): Locator {
  return locator.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]",
  );
}

async function login(page: Page, who: "manager"): Promise<void> {
  await page.goto(`${APPURL}/login`);
  await page.getByLabel(/e-?mail/i).fill(credentialsLocal1.users[who]!.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function drenar(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${APPURL}/api/v1/cron/event-log-drain`, {
      method: "POST",
      headers: { authorization: `Bearer ${internalSecret()}` },
    });
    if (!res.ok) throw new Error(`drain → HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 700));
  }
}

test.describe("the agent organizes the operation and the screen tells who was", () => {
  test("creates a stage, turns on automation, and the external egress remains blocked", async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(EVIDENCE, { recursive: true });
    const agent = tokenDoagent();

    const received: Array<{ url: string; corpo: string }> = [];
    const receiver = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received.push({ url: req.url ?? "", corpo: body });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", r));
    const port = (receiver.address() as AddressInfo).port;
    const urlOfReceiver = `http://127.0.0.1:${port}/recebido`;

    let stageId: string | null = null;
    let pipelineId: string | null = null;
    let ruleId: string | null = null;
    let sourceId: string | null = null;

    try {
      await login(page, "manager");

      const pipelines = (await agentCalls(agent.bearer, "crm_list_pipelines", {})) as {
        pipelines: Array<{ id: string; name: string; is_default: boolean }>;
      };
      const pipeline = pipelines.pipelines.find((p) => p.is_default) ?? pipelines.pipelines[0]!;
      expect(pipeline, "a org de E2E precisa de ao menos um funil").toBeTruthy();
      pipelineId = pipeline.id;

      const created = (await agentCalls(agent.bearer, "crm_create_stage", {
        pipeline_id: pipeline.id,
        name: stage,
      })) as { stage_id: string; etapas: Array<{ id: string; name: string }> };
      stageId = created.stage_id;
      expect(created.etapas.map((e) => e.name)).toContain(stage);

      await page.goto(`${APPURL}/app/settings/tenant/pipelines`);
      const headerDopipeline = page.getByTestId(`abrir-funil-${pipeline.id}`);
      if ((await headerDopipeline.getAttribute("aria-expanded")) === "false") {
        await headerDopipeline.click();
      }
      const lineDastage = page.getByTestId(`etapa-${stageId}`);
      await expect(lineDastage).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId(`nome-${stageId}`)).toHaveValue(stage);
      const badgeDastage = lineDastage.locator('[data-autoria="ai"]');
      await expect(badgeDastage).toBeVisible();
      await expect(badgeDastage).toContainText(/alterado pelo assistente/i);
      await page.screenshot({
        path: path.join(EVIDENCE, "w4-etapa-criada-pelo-agente.png"),
        fullPage: true,
      });

      const creation = await page.request.post(`${APPURL}/api/v1/automation-rules`, {
        data: {
          name: rule,
          trigger_event: "lead.created",
          conditions: [],
          actions: [{ type: "call_webhook", config: { url: urlOfReceiver } }],
        },
      });
      expect(creation.status(), await creation.text()).toBe(201);
      ruleId = ((await creation.json()) as { data: { id: string } }).data.id;

      const before = (await agentCalls(agent.bearer, "crm_list_automation_rules", {})) as {
        regras: Array<{ id: string; is_active: boolean; acoes: string[] }>;
      };
      const viewPeloagent = before.regras.find((r) => r.id === ruleId)!;
      expect(viewPeloagent.is_active).toBe(false);
      expect(viewPeloagent.acoes).toEqual(["call_webhook"]);
      expect(JSON.stringify(viewPeloagent)).not.toContain("127.0.0.1");

      await agentCalls(agent.bearer, "crm_set_automation_rule_active", {
        rule_id: ruleId,
        is_active: true,
      });

      await page.goto(`${APPURL}/app/webhooks`);
      await page.getByRole("tab", { name: "Automations" }).click();
      const tituloDarule = page.getByText(rule, { exact: true }).first();
      await expect(tituloDarule).toBeVisible({ timeout: 15_000 });
      const cardDarule = cardOf(tituloDarule);
      await expect(cardDarule).toContainText("Active", { timeout: 15_000 });
      const badgeDarule = cardDarule.locator('[data-autoria="ai"]').first();
      await expect(badgeDarule).toBeVisible();
      await expect(badgeDarule).toContainText(/alterado pelo assistente/i);
      await page.screenshot({
        path: path.join(EVIDENCE, "w4-regra-ligada-pelo-agente.png"),
        fullPage: true,
      });

      const sourceLocal1 = (await agentCalls(agent.bearer, "crm_create_webhook_source", {
        name: source,
        default_pipeline_id: pipeline.id,
        default_stage_id: created.etapas[0]!.id,
      })) as { id: string; path_token: string };
      sourceId = sourceLocal1.id;

      const delivery = await fetch(`${APPURL}/api/v1/webhooks/in/${sourceLocal1.path_token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `Lead W4 ${ts}`, phone: `+5511${String(ts).slice(-9)}` }),
      });
      expect(delivery.ok, `entrada automática recusou o POST: ${await delivery.text()}`).toBe(true);

      await drenar();

      expect(
        received,
        "o guard de egress deixou passar um POST para endereço privado",
      ).toEqual([]);

      await page.goto(`${APPURL}/app/webhooks`);
      await page.getByRole("tab", { name: "Activity" }).click();
      const execution = page.getByText(rule, { exact: true }).first();
      await expect(execution).toBeVisible({ timeout: 20_000 });
      await expect(cardOf(execution)).toContainText(/falhou|parcial/i, { timeout: 20_000 });
      await page.screenshot({
        path: path.join(EVIDENCE, "w4-egress-barrado-com-registro.png"),
        fullPage: true,
      });
    } finally {
      await new Promise<void>((r) => receiver.close(() => r()));
      if (ruleId) await page.request.delete(`${APPURL}/api/v1/automation-rules/${ruleId}`);
      if (sourceId) await page.request.delete(`${APPURL}/api/v1/webhook-sources/${sourceId}`);
      if (stageId && pipelineId) {
        await agentCalls(agent.bearer, "crm_archive_stage", {
          pipeline_id: pipelineId,
          stage_id: stageId,
          move_leads_to_stage_id: null,
        }).catch((err: unknown) => {
          console.error("[e2e] limpeza da etapa falhou:", err);
        });
      }
    }
  });
});
