import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "evidence", "followup-dossie");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
}

function concludesShift(orgId: string, enrollmentId: string, nodeId: string, result: unknown): void {
  execFileSync(
    "npx",
    [
      "tsx",
      "scripts/e2e-followup-journey-helpers.ts",
      "complete-turn",
      orgId,
      enrollmentId,
      nodeId,
      JSON.stringify(result),
    ],
    { encoding: "utf8" },
  );
}

function helper(args: string[]): unknown {
  const saida = execFileSync("npx", ["tsx", "scripts/e2e-followup-journey-helpers.ts", ...args], { encoding: "utf8" });
  return JSON.parse(saida.trim().split("\n").filter(Boolean).pop() ?? "null");
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();
const INTERNAL_SECRET = (carregarEnvLocal().INTERNAL_SECRET ?? "").trim();

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

interface ApiOk<T> {
  data: T;
}

interface Scenario {
  flowId: string;
  flowName: string;
  contactId: string;
  contactName: string;
  enrollmentId: string;
  leadId: string;
  pipelineId: string;
}

async function buildsScenario(page: Page, tag: string, graphLocal?: object): Promise<Scenario> {
  const stamp = Date.now();
  const flowName = `E2E Dossiê ${tag} ${stamp}`;
  const contactName = `Cliente Dossiê ${tag} ${stamp}`;

  const flowRes = await page.request.post("/api/v1/ai/followup-flows", { data: { name: flowName } });
  expect(flowRes.status()).toBe(201);
  const { data: flow } = (await flowRes.json()) as ApiOk<{ id: string }>;

  const graph = graphLocal ?? {
    nodes: [
      { id: "trigger-1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
      {
        id: "wait-1",
        type: "wait",
        label: "Deixa esfriar",
        position: { x: 0, y: 120 },
        config: { mode: "fixed", duration_ms: 14_400_000 },
      },
      { id: "end-1", type: "end", label: "End", position: { x: 0, y: 240 }, config: { outcome: "exhausted" } },
    ],
    edges: [
      { id: "edge-1", source: "trigger-1", target: "wait-1", priority: 0, condition: { type: "always" } },
      { id: "edge-2", source: "wait-1", target: "end-1", priority: 0, condition: { type: "always" } },
    ],
  };
  expect((await page.request.patch(`/api/v1/ai/followup-flows/${flow.id}`, { data: { draft_graph: graph } })).status()).toBe(200);
  expect((await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/publish`, { data: {} })).status()).toBe(200);

  const contactRes = await page.request.post("/api/v1/contacts", { data: { display_name: contactName } });
  expect(contactRes.status()).toBe(201);
  const { data: contactResult } = (await contactRes.json()) as ApiOk<{ contact: { id: string } }>;
  const contactId = contactResult.contact.id;

  const pipelineRes = await page.request.get("/api/v1/pipelines/default");
  expect(pipelineRes.status()).toBe(200);
  const { data: pipeline } = (await pipelineRes.json()) as ApiOk<{
    pipeline: { id: string };
    stages: Array<{ id: string }>;
  }>;
  const pipelineId = pipeline.pipeline.id;
  const stageId = pipeline.stages[0]?.id;
  if (!stageId) throw new Error("funil padrão sem etapas — não há onde criar o negócio");

  const leadRes = await page.request.post("/api/v1/leads", {
    data: { pipeline_id: pipelineId, stage_id: stageId, title: contactName, contact_id: contactId },
  });
  expect(leadRes.status()).toBe(201);
  const { data: lead } = (await leadRes.json()) as ApiOk<{ id: string }>;

  const enrollRes = await page.request.post("/api/v1/ai/followups/enrollments", {
    data: { pointer_id: flow.id, contact_id: contactId },
  });
  expect(enrollRes.status()).toBe(201);
  const { data: enrollment } = (await enrollRes.json()) as ApiOk<{ id: string }>;

  return { flowId: flow.id, flowName, contactId, contactName, enrollmentId: enrollment.id, leadId: lead.id, pipelineId };
}

async function wheelTickOfEngine(page: Page): Promise<void> {
  const res = await page.request.post("/api/v1/cron/followup-flow-worker", {
    headers: { authorization: `Bearer ${INTERNAL_SECRET}` },
  });
  expect(res.status(), "o cron do follow-up precisa aceitar o segredo interno").toBe(200);
}

async function cleans(page: Page, c: Scenario): Promise<void> {
  await page.request.post(`/api/v1/ai/followups/enrollments/${c.enrollmentId}/cancel`, { data: {} });
  await page.request.post(`/api/v1/ai/followup-flows/${c.flowId}/disable`, { data: {} });
}

test.describe("follow-up dossier — read the story and intervene", () => {
  test.skip(INTERNAL_SECRET === "", "INTERNAL_SECRET ausente no .env.local — o tick do motor não roda");

  test("manager opens the dossier in the queue, reads the translated story and intervenes", async ({ page }) => {
    test.setTimeout(180_000);
    await login(page, creds.users.manager!.email);
    const scenario = await buildsScenario(page, "mgr");

    await wheelTickOfEngine(page);
    await wheelTickOfEngine(page);

    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.getByLabel("Search contact").fill(scenario.contactName);
    await page.waitForResponse(
      (r) => r.url().includes("/api/v1/ai/followups/queue") && r.url().includes("q=") && r.status() === 200,
      { timeout: 60_000 },
    );
    const row = page.locator('[data-testid="queue-row"]', { hasText: scenario.contactName });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByTestId("queue-abrir-dossie").click();
    await page.waitForURL(new RegExp(`/app/ai/followups/enrollments/${scenario.enrollmentId}`));

    await expect(page.getByRole("heading", { name: scenario.contactName })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-status")).toHaveText("Active", { timeout: 30_000 });
    await expect(page.getByTestId("dossie-onde-esta")).toContainText("Deixa esfriar");

    const timeline = page.getByTestId("dossie-timeline");
    await expect(timeline).toContainText("Moved forward");
    await expect(timeline).toContainText("Started waiting");
    await expect(timeline).not.toContainText("node_advanced");
    await expect(timeline).not.toContainText("wait_started");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "01-dossie-timeline.png"), fullPage: true });

    await page.getByTestId("dossie-pausar").click();
    await expect(page.getByText("Follow-up paused.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-status")).toHaveText("Paused by a person");
    await expect(page.getByTestId("dossie-proximo-passo")).toContainText("Stopped until someone resumes it");
    await expect(timeline).toContainText("Paused by a team member");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "02-pausado.png"), fullPage: true });

    await expect(page.getByTestId("dossie-adiar")).toHaveCount(0);
    await expect(page.getByTestId("dossie-pular")).toHaveCount(0);

    await page.getByTestId("dossie-retomar").click();
    await expect(page.getByText("Follow-up resumed.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-status")).toHaveText("Active", { timeout: 30_000 });
    await expect(timeline).toContainText("Resumed by a team member");

    await page.getByTestId("dossie-adiar").click();
    const fromHereOneMonth = new Date(Date.now() + 30 * 24 * 3_600_000);
    const p = (n: number) => String(n).padStart(2, "0");
    await page
      .getByTestId("dossie-adiar-quando")
      .fill(
        `${fromHereOneMonth.getFullYear()}-${p(fromHereOneMonth.getMonth() + 1)}-${p(fromHereOneMonth.getDate())}T${p(fromHereOneMonth.getHours())}:${p(fromHereOneMonth.getMinutes())}`,
      );
    await page.getByTestId("dossie-adiar-confirmar").click();
    await expect(page.getByText("Follow-up postponed.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-proximo-passo")).toContainText(
      `${p(fromHereOneMonth.getDate())}/${p(fromHereOneMonth.getMonth() + 1)}/${fromHereOneMonth.getFullYear()}`,
    );
    await expect(timeline).toContainText("Postponed by a team member");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "03-adiado.png"), fullPage: true });

    await page.getByTestId("dossie-pular").click();
    await expect(page.getByText("Step skipped.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-onde-esta")).toContainText("End");
    await expect(timeline).toContainText("Step skipped by a team member");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "04-pulado.png"), fullPage: true });

    await page.goto(`/app/pipelines/${scenario.pipelineId}`);
    const card = page.getByRole("group", { name: `Negócio: ${scenario.contactName}` });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.getByRole("button", { name: scenario.contactName }).click();
    const dossierOfDeal = page.getByRole("dialog");
    await expect(dossierOfDeal).toContainText("Follow-up paused");
    await expect(dossierOfDeal).toContainText("Follow-up resumed");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "05-timeline-do-negocio.png"), fullPage: true });

    await cleans(page, scenario);
  });

  test("viewer reads the entire dossier and has no intervention button — not even on the server", async ({ page }) => {
    test.setTimeout(120_000);
    await login(page, creds.users.manager!.email);
    const scenario = await buildsScenario(page, "viewer");
    await wheelTickOfEngine(page);

    await page.context().clearCookies();
    await login(page, creds.users.viewer!.email);

    for (const action of ["pause", "resume", "snooze", "skip"]) {
      const res = await page.request.post(`/api/v1/ai/followups/enrollments/${scenario.enrollmentId}/${action}`, {
        data: action === "snooze" ? { next_eval_at: new Date(Date.now() + 3_600_000).toISOString() } : {},
      });
      expect(res.status(), `${action} devia recusar viewer`).toBe(403);
      expect(((await res.json()) as { error?: { code?: string } }).error?.code).toBe("forbidden_role");
    }

    await page.goto(`/app/ai/followups/enrollments/${scenario.enrollmentId}`);
    await expect(page.getByRole("heading", { name: scenario.contactName })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("dossie-timeline")).toBeVisible();
    await expect(page.getByTestId("dossie-acoes")).toHaveCount(0);
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "06-viewer-so-leitura.png"), fullPage: true });

    await page.context().clearCookies();
    await login(page, creds.users.manager!.email);
    await cleans(page, scenario);
  });

  test("the dossier shows the time the AI chose — and how much it asked for before the cut", async ({ page }) => {
    test.setTimeout(180_000);
    await login(page, creds.users.manager!.email);

    const stamp = Date.now();
    const flowName = `E2E Dossiê plano ${stamp}`;
    const contactName = `Cliente Dossiê plano ${stamp}`;
    const { data: flow } = (await (
      await page.request.post("/api/v1/ai/followup-flows", { data: { name: flowName } })
    ).json()) as ApiOk<{ id: string }>;

    const graph = {
      nodes: [
        { id: "trigger-1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "wait-1",
          type: "wait",
          label: "Deixa esfriar",
          position: { x: 0, y: 120 },
          config: { mode: "smart", min_ms: 600_000, max_ms: 43_200_000, guidance: "o cliente pediu calma" },
        },
        { id: "end-1", type: "end", label: "End", position: { x: 0, y: 240 }, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "edge-1", source: "trigger-1", target: "wait-1", priority: 0, condition: { type: "always" } },
        { id: "edge-2", source: "wait-1", target: "end-1", priority: 0, condition: { type: "always" } },
      ],
    };
    expect((await page.request.patch(`/api/v1/ai/followup-flows/${flow.id}`, { data: { draft_graph: graph } })).status()).toBe(200);
    expect((await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/publish`, { data: {} })).status()).toBe(200);

    const { data: contactResult } = (await (
      await page.request.post("/api/v1/contacts", { data: { display_name: contactName } })
    ).json()) as ApiOk<{ contact: { id: string } }>;
    const { data: enrollment } = (await (
      await page.request.post("/api/v1/ai/followups/enrollments", {
        data: { pointer_id: flow.id, contact_id: contactResult.contact.id },
      })
    ).json()) as ApiOk<{ id: string }>;

    await wheelTickOfEngine(page);
    concludesShift(creds.org_id, enrollment.id, "trigger-1", {
      kind: "planned",
      modelo: "anthropic/claude-sonnet-4-6",
      propostas: [
        { node_id: "wait-1", aguardar_ms: 259_200_000, motivo: "o cliente pediu para retomar semana que vem" },
      ],
    });

    await page.goto(`/app/ai/followups/enrollments/${enrollment.id}`);
    const block = page.getByTestId("dossie-plano-de-tempo");
    await expect(block).toBeVisible({ timeout: 30_000 });
    await expect(block).toContainText("esperar 12 horas");
    await expect(block.getByTestId("dossie-espera-clampada")).toBeVisible();
    await expect(block.getByTestId("dossie-espera-pedido")).toContainText("a IA pediu 3 dias");
    await expect(block).toContainText("o cliente pediu para retomar semana que vem");
    await expect(block).toContainText("seu limite: de 10 minutos a 12 horas");

    const history = page.getByTestId("dossie-timeline");
    await expect(history).toContainText("The agent decided how long to wait at each step");
    await expect(history).toContainText("Asked the agent to plan the wait times");
    await expect(history).not.toContainText("timing_plan_decidido");
    await expect(history).not.toContainText("escrever a mensagem");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "07-plano-de-tempo.png"), fullPage: true });

    await page.request.post(`/api/v1/ai/followups/enrollments/${enrollment.id}/cancel`, { data: {} });
    await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/disable`, { data: {} });
  });

  test("o classify no response: the dossier says WAIT and, after the deadline, the customer did not respond", async ({ page }) => {
    test.setTimeout(180_000);
    await login(page, creds.users.manager!.email);
    const P = { x: 0, y: 0 };
    const scenario = await buildsScenario(page, "classificar", {
      nodes: [
        { id: "trigger-1", type: "trigger", label: "Start", position: P, config: {} },
        {
          id: "classify-1",
          type: "ai_classify",
          label: "Classify reply",
          position: P,
          config: { classes: ["quer"], grace_timeout_ms: 86_400_000 },
        },
        { id: "end-quer", type: "end", label: "Quer", position: P, config: { outcome: "converted" } },
        { id: "end-sem-resposta", type: "end", label: "No response", position: P, config: { outcome: "exhausted" } },
        { id: "end-outros", type: "end", label: "Outros", position: P, config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "edge-1", source: "trigger-1", target: "classify-1", priority: 0, condition: { type: "always" } },
        { id: "edge-2", source: "classify-1", target: "end-quer", priority: 0, condition: { type: "class_match", value: "quer" } },
        { id: "edge-3", source: "classify-1", target: "end-sem-resposta", priority: 0, condition: { type: "class_match", value: "no_reply" } },
        { id: "edge-4", source: "classify-1", target: "end-outros", priority: 0, condition: { type: "always" } },
      ],
    });

    const whereIs = () => helper(["get-enrollment", scenario.enrollmentId]) as { current_node_id: string; status: string };
    async function tickUntil(arrived: (e: { current_node_id: string; status: string }) => boolean, label: string): Promise<void> {
      for (let i = 0; i < 8 && !arrived(whereIs()); i++) await wheelTickOfEngine(page);
      expect(arrived(whereIs()), `o motor não chegou a "${label}": ${JSON.stringify(whereIs())}`).toBe(true);
    }

    await tickUntil((e) => e.current_node_id === "classify-1" && e.status === "waiting_reply", "classificar esperando");
    concludesShift(creds.org_id, scenario.enrollmentId, "classify-1", { kind: "awaiting_reply" });
    helper(["fast-forward-enrollment", scenario.enrollmentId]);
    await tickUntil((e) => e.current_node_id === "end-sem-resposta", "carência vencida → Sem resposta");

    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.getByLabel("Search contact").fill(scenario.contactName);
    await page.waitForResponse(
      (r) => r.url().includes("/api/v1/ai/followups/queue") && r.url().includes("q=") && r.status() === 200,
      { timeout: 60_000 },
    );
    const row = page.locator('[data-testid="queue-row"]', { hasText: scenario.contactName });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByTestId("queue-abrir-dossie").click();
    await page.waitForURL(new RegExp(`/app/ai/followups/enrollments/${scenario.enrollmentId}`));

    const history = page.getByTestId("dossie-timeline");
    await expect(history).toContainText("Waiting for the client's reply", { timeout: 30_000 });
    await expect(history).toContainText("The client didn't reply within the time limit");
    await expect(history).toContainText("foi para Sem resposta");
    await expect(history).not.toContainText("classify_waiting");
    await expect(history).not.toContainText("no_reply");
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "08-classificar-sem-resposta.png"), fullPage: true });

    await cleans(page, scenario);
  });
});
