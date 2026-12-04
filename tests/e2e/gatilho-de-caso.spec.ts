import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "evidence", "gatilho-de-caso");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const WAIT = 60_000;

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  admin_totp?: { factor_id: string; secret: string };
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error(
      "Faltam credenciais de E2E. Copie as do maestro e NÃO rode seed-e2e-credentials.ts " +
        "(ele rotaciona o TOTP do admin e derruba o run das outras frentes).",
    );
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

let creds = loadCreds();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

function helper<T>(...args: string[]): T {
  const saida = execFileSync("npx", ["tsx", "scripts/e2e-followup-journey-helpers.ts", ...args], {
    encoding: "utf8",
  });
  const row = saida.trim().split("\n").filter(Boolean).pop()!;
  return JSON.parse(row) as T;
}

function secretInternal(): string {
  const secret = carregarEnvLocal().INTERNAL_SECRET?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado no ambiente");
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

async function drena(page: Page, secret: string): Promise<void> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${secret}` },
  });
  expect(r.status(), "o dreno tem que responder 200").toBe(200);
  const summary = ((await r.json()) as { data: { failed: number; dead: number } }).data;
  expect(summary.failed + summary.dead, "nenhum handler pode ter falhado no dreno").toBe(0);
}

test.describe("open case trigger", () => {
  test.beforeAll(() => {
    if (!creds.followup_agent_fixtures) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
      creds = loadCreds();
    }
    execFileSync("npx", ["tsx", "scripts/e2e-followup-journey-helpers.ts", "prepare-agent-fixtures"], {
      stdio: "inherit",
    });
  });

  test("the case opened by the agent sets up the follow-up, and resolving it cancels it", async ({ page }) => {
    test.setTimeout(240_000);
    expect(creds.admin_totp?.secret, "seed deve gravar admin_totp").toBeTruthy();

    await loginWithTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);
    const secret = secretInternal();

    const brand = Date.now();
    let flowId = "";
    let agentId = "";

    try {
      const scenario = helper<{ contactId: string; contactName: string; conversationId: string }>(
        "seed-silent-contact",
        "5",
        `caso-${brand}`,
      );

      const createsFlow = await page.request.post("/api/v1/ai/followup-flows", {
        data: { name: `E2E Gatilho Caso ${brand}` },
      });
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
      await page.getByRole("option", { name: "Agent asked for help", exact: true }).click({ timeout: WAIT });

      await expect(panel.getByText(/Comece o fluxo por uma espera/i)).toBeVisible({ timeout: WAIT });

      await page.screenshot({ path: path.join(ARTIFACTS_DIR, "caso-01-gatilho-armado.png"), fullPage: true });

      await panel.getByTestId("trigger-config-save").click();
      await expect(buttonOfTrigger).toHaveText("Gatilho: quando o agente pede ajuda", { timeout: WAIT });

      const saved = await page.request.get(`/api/v1/ai/followup-flows/${flowId}`);
      expect(
        ((await saved.json()) as { data: { trigger_config: { kind: string } } }).data.trigger_config.kind,
      ).toBe("case_opened");

      await page.getByRole("button", { name: /^Publicar$/ }).click();
      await expect(page.getByText("Flow published.").first()).toBeVisible({ timeout: WAIT });
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, "caso-02-publicado.png"), fullPage: true });

      const fixtures = creds.followup_agent_fixtures!;
      const createsAgent = await page.request.post("/api/v1/ai/agents", {
        data: {
          name: `E2E Agente Caso ${brand}`,
          version: {
            system_prompt: "Agente de teste E2E do gatilho de caso.",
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
      expect(
        (await page.request.post(`/api/v1/ai/agents/${agentId}/publish`, { data: { version_id: created.data.version.id } })).status(),
        "o gate só libera com agente PUBLICADO",
      ).toBe(200);

      const caseValue = helper<{ caseId: string }>("abrir-caso", scenario.conversationId, "agent");
      expect(caseValue.caseId).toBeTruthy();

      await expect
        .poll(
          async () => {
            await drena(page, secret);
            const queue = await page.request.get("/api/v1/ai/followups/queue?limit=100");
            const { data: date } = (await queue.json()) as {
              data: { items?: Array<{ contact: { id: string } }> } | Array<{ contact: { id: string } }>;
            };
            const items = Array.isArray(date) ? date : (date.items ?? []);
            return items.some((i) => i.contact.id === scenario.contactId);
          },
          { timeout: 60_000, message: "o follow-up tem que nascer do caso aberto" },
        )
        .toBe(true);

      await page.goto("/app/ai/followups");
      await page.getByRole("tab", { name: "Queue" }).click();
      const row = page.getByTestId("queue-row").filter({ hasText: scenario.contactName });
      await expect(row).toHaveCount(1, { timeout: WAIT });
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, "caso-03-fila-com-o-followup.png"), fullPage: true });

      helper("fechar-caso", caseValue.caseId);
      await expect
        .poll(
          async () => {
            await drena(page, secret);
            const queue = await page.request.get("/api/v1/ai/followups/queue?limit=100");
            const { data: date } = (await queue.json()) as {
              data:
                | { items?: Array<{ contact: { id: string }; status: string }> }
                | Array<{ contact: { id: string }; status: string }>;
            };
            const items = Array.isArray(date) ? date : (date.items ?? []);
            return items.find((i) => i.contact.id === scenario.contactId)?.status ?? "(sumiu da fila)";
          },
          {
            timeout: 60_000,
            message:
              "resolver o caso tem que CANCELAR o follow-up — sem isto o cliente é cobrado sobre um problema já resolvido",
          },
        )
        .toBe("cancelled");

      await page.reload();
      await page.getByRole("tab", { name: "Queue" }).click();
      await page.getByLabel("Search contact").fill(scenario.contactName);
      const rowCanceled = page.getByTestId("queue-row").filter({ hasText: scenario.contactName });
      await expect(rowCanceled).toHaveCount(1, { timeout: WAIT });
      await expect(rowCanceled.getByText("Canceled", { exact: true })).toBeVisible({ timeout: WAIT });
      await page.screenshot({ path: path.join(ARTIFACTS_DIR, "caso-04-cancelado-apos-resolver.png"), fullPage: true });
    } finally {
      if (flowId) await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
      if (agentId) await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});
