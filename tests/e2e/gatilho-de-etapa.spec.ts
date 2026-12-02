import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "evidence", "gatilho-de-etapa");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const WAIT = 60_000;

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { factor_id: string; secret: string };
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(
      "Faltam credenciais de E2E. Copie as do maestro — `cp /Users/rafaelmelgaco/fv-integra/.e2e-creds.json .` — " +
        "e NÃO rode scripts/seed-e2e-credentials.ts (ele rotaciona o TOTP do admin e derruba o run das outras frentes).",
    );
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

let creds = loadCreds();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

function secretInternal(): string {
  const secret = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado em .env.local");
  return secret;
}

async function loginWithTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await expect(page.locator("#email")).toBeVisible({ timeout: WAIT });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/, { timeout: WAIT });

  for (let attempt = 0; attempt < 3; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 20_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA falhou depois de 2 tentativas de TOTP");
}

const GRAPH_MINIMUM = {
  nodes: [
    { id: "trigger-1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "end-1", type: "end", label: "End", position: { x: 0, y: 200 }, config: { outcome: "exhausted" } },
  ],
  edges: [{ id: "edge-1", source: "trigger-1", target: "end-1", priority: 0, condition: { type: "always" } }],
};

test.describe("funnel step trigger", () => {
  test.beforeAll(() => {
    if (!creds.followup_agent_fixtures) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
      creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    }
    execFileSync("npx", ["tsx", "scripts/e2e-followup-journey-helpers.ts", "prepare-agent-fixtures"], {
      stdio: "inherit",
    });
  });

  test("the deal moved on the board to the chosen stage sets up the follow-up alone", async ({ page }) => {
    test.setTimeout(180_000);
    expect(creds.admin_totp?.secret, "seed deve gravar admin_totp").toBeTruthy();
    expect(creds.followup_agent_fixtures, "seed-e2e-followup-agent.ts deve gravar as fixtures").toBeTruthy();

    await loginWithTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);

    const brand = Date.now();
    const nameOfFlow = `E2E Gatilho Etapa ${brand}`;
    let flowId = "";
    let agentId = "";
    let pipelineId = "";
    let dealId = "";

    try {
      const pipelineRes = await page.request.post("/api/v1/pipelines", {
        data: { name: `E2E Funil Gatilho ${brand}` },
      });
      expect(pipelineRes.status()).toBe(201);
      const { data: pipelines } = (await pipelineRes.json()) as { data: { pipelines: Array<{ id: string; name: string }> } };
      const pipeline = pipelines.pipelines.find((p) => p.name === `E2E Funil Gatilho ${brand}`)!;
      expect(pipeline, "o funil recém-criado tem que voltar na lista").toBeTruthy();
      pipelineId = pipeline.id;

      const stagesRes = await page.request.get(`/api/v1/pipelines/${pipeline.id}/agent-mapping`);
      expect(stagesRes.status()).toBe(200);
      const { data: map } = (await stagesRes.json()) as { data: { etapas: Array<{ id: string; name: string }> } };
      expect(map.etapas.length, "funil novo nasce com etapas").toBeGreaterThanOrEqual(2);
      const stageOrigem = map.etapas[0]!;
      const stageDestination = map.etapas[1]!;

      const contactRes = await page.request.post("/api/v1/contacts", {
        data: { display_name: `Contato Gatilho ${brand}`, phone_number: `+5511${String(brand).slice(-9)}` },
      });
      expect(contactRes.status()).toBe(201);
      const { data: responseOfContact } = (await contactRes.json()) as {
        data: { contact: { id: string; display_name: string } };
      };
      const contact = responseOfContact.contact;
      expect(contact.id, "o contato precisa nascer com id — sem ele o negócio fica sem contato").toBeTruthy();

      const dealRes = await page.request.post("/api/v1/leads", {
        data: {
          pipeline_id: pipeline.id,
          stage_id: stageOrigem.id,
          contact_id: contact.id,
          title: `Negócio Gatilho ${brand}`,
        },
      });
      expect(dealRes.status()).toBe(201);
      const { data: deal } = (await dealRes.json()) as { data: { id: string; title: string } };
      dealId = deal.id;

      const createsFlow = await page.request.post("/api/v1/ai/followup-flows", { data: { name: nameOfFlow } });
      expect(createsFlow.status()).toBe(201);
      flowId = ((await createsFlow.json()) as { data: { id: string } }).data.id;
      expect(
        (await page.request.patch(`/api/v1/ai/followup-flows/${flowId}`, { data: { draft_graph: GRAPH_MINIMUM } }))
          .status(),
      ).toBe(200);

      await page.goto(`/app/ai/followups/${flowId}`);
      await expect(page.getByTestId("flow-builder-shell")).toBeVisible({ timeout: WAIT });

      const buttonOfTrigger = page.getByTestId("trigger-config-button");
      await expect(buttonOfTrigger).toHaveText("Gatilho: Manual", { timeout: WAIT });
      await buttonOfTrigger.click();

      const panel = page.getByTestId("trigger-config-panel");
      await expect(panel).toBeVisible({ timeout: WAIT });
      await panel.getByRole("combobox").first().click();
      await page.getByRole("option", { name: "Pipeline stage", exact: true }).click();

      const selectorOfStage = page.getByTestId("trigger-stage-select");
      await expect(selectorOfStage).toBeEnabled({ timeout: WAIT });
      await selectorOfStage.click();
      await page
        .getByRole("option", { name: `${stageDestination.name} · ${pipeline.name}`, exact: true })
        .click({ timeout: WAIT });
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "gatilho-etapa-01-configurado.png"),
        fullPage: true,
      });

      await panel.getByTestId("trigger-config-save").click();
      await expect(buttonOfTrigger).toHaveText(`Gatilho: entrou em «${stageDestination.name}» em ${pipeline.name}`, {
        timeout: WAIT,
      });

      const triggerSaved = await page.request.get(`/api/v1/ai/followup-flows/${flowId}`);
      expect(
        ((await triggerSaved.json()) as { data: { trigger_config: { params?: { stage_id?: string } } } }).data
          .trigger_config.params?.stage_id,
        "o gatilho tem que apontar para a etapa DESTE funil, não para a homônima de outro",
      ).toBe(stageDestination.id);

      await page.getByRole("button", { name: /^Publicar$/ }).click();
      await expect(page.getByText("Flow published.").first()).toBeVisible({ timeout: WAIT });
      const afterOfPublish = await page.request.get(`/api/v1/ai/followup-flows/${flowId}`);
      expect(((await afterOfPublish.json()) as { data: { status: string } }).data.status).toBe("active");
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "gatilho-etapa-02-publicado.png"),
        fullPage: true,
      });

      const fixtures = creds.followup_agent_fixtures!;
      const createsAgent = await page.request.post("/api/v1/ai/agents", {
        data: {
          name: `E2E Agente Gatilho ${brand}`,
          version: {
            system_prompt: "Agente de teste E2E do gatilho de etapa.",
            provider: "anthropic",
            model: "claude-sonnet-4-6",
            credential_id: fixtures.credential_id,
            channel_session_id: fixtures.channel_session_id,
            followup: { enabled: true, flow_pointer_ids: [flowId] },
          },
        },
      });
      expect(createsAgent.status()).toBe(201);
      const created = (await createsAgent.json()) as { data: { agent: { id: string }; version: { id: string } } };
      agentId = created.data.agent.id;
      const publicAgent = await page.request.post(`/api/v1/ai/agents/${agentId}/publish`, {
        data: { version_id: created.data.version.id },
      });
      expect(publicAgent.status(), "o gate só libera com agente PUBLICADO").toBe(200);

      await page.goto(`/app/pipelines/${pipeline.id}`);
      const card = page.getByRole("group", { name: `Negócio: ${deal.title}` });
      await expect(card).toBeVisible({ timeout: WAIT });
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "gatilho-etapa-03-antes-do-movimento.png"),
        fullPage: true,
      });

      await card.focus();
      await page.keyboard.press("Space");
      await page.waitForTimeout(400);
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(400);
      await page.keyboard.press("Space");

      await expect
        .poll(
          async () => {
            const r = await page.request.get(`/api/v1/pipelines/${pipeline.id}/board`);
            const { data: date } = (await r.json()) as { data: { leads: Array<{ id: string; stage_id: string }> } };
            return date.leads.find((l) => l.id === deal.id)?.stage_id ?? null;
          },
          { timeout: 60_000, message: "o card tem que ter mudado de etapa no banco" },
        )
        .toBe(stageDestination.id);
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "gatilho-etapa-04-depois-do-movimento.png"),
        fullPage: true,
      });

      const secret = secretInternal();
      await expect
        .poll(
          async () => {
            const r = await page.request.post("/api/v1/cron/event-log-drain", {
              headers: { authorization: `Bearer ${secret}` },
            });
            expect(r.status(), "o dreno tem que responder 200").toBe(200);
            const summary = ((await r.json()) as { data: { failed: number; dead: number } }).data;
            expect(summary.failed + summary.dead, "nenhum handler pode ter falhado no dreno").toBe(0);
            const queue = await page.request.get("/api/v1/ai/followups/queue?limit=100");
            const { data: date } = (await queue.json()) as {
              data: { items?: Array<{ contact: { id: string } }> } | Array<{ contact: { id: string } }>;
            };
            const items = Array.isArray(date) ? date : (date.items ?? []);
            return items.some((i) => i.contact.id === contact.id);
          },
          { timeout: 60_000, message: "o follow-up tem que nascer do movimento de etapa" },
        )
        .toBe(true);

      await page.goto("/app/ai/followups");
      await page.getByRole("tab", { name: "Queue" }).click();
      const row = page.getByTestId("queue-row").filter({ hasText: contact.display_name });
      await expect(row).toHaveCount(1, { timeout: WAIT });
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "gatilho-etapa-05-fila-com-o-followup.png"),
        fullPage: true,
      });
    } finally {
      try {
        if (dealId) {
          await page.request.post("/api/v1/leads/bulk", { data: { action: "delete", lead_ids: [dealId] } });
        }
        if (pipelineId) await page.request.delete(`/api/v1/pipelines/${pipelineId}?definitivo=1`);
      } catch {
        // cleanup is best-effort: the test failure must be the test's own,
        // never the teardown's.
      }
      if (flowId) await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
      if (agentId) await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});
