import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "e2e-artifacts");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

interface Creds {
  org_id: string;
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { factor_id: string; secret: string };
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.admin || !c.admin_totp;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

function loadInternalSecret(): string {
  const envDeTeste = carregarEnvLocal();
  const match = [null, envDeTeste.INTERNAL_SECRET];
  const secret = match?.[1]?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado em .env.local");
  return secret;
}

let creds = loadCreds();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});
const secret = loadInternalSecret();

/** Roda 1 subcomando do helper de SQL cru e devolve o JSON impresso na última linha. */
function runHelper(args: string[]): unknown {
  const stdout = execFileSync("npx", ["tsx", "scripts/e2e-followup-journey-helpers.ts", ...args], {
    encoding: "utf8",
  });
  const lastLine = stdout.trim().split("\n").filter(Boolean).pop();
  if (!lastLine) throw new Error(`e2e-followup-journey-helpers ${args[0]} não imprimiu JSON`);
  return JSON.parse(lastLine);
}

async function loginWithTotp(page: Page, email: string, secretTotp: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    const code = generateTotp(secretTotp);
    const firstDigit = page.locator('input[aria-label="Dígito 1"]');
    await firstDigit.click();
    await page.keyboard.type(code, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 8_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA challenge failed after 2 TOTP attempts");
}

async function connectHandles(
  page: Page,
  sourceNodeId: string,
  targetNodeId: string,
  sourceHandleId?: string,
): Promise<void> {
  // Nó que ramifica tem uma bolinha por saída: `.source` sozinho casa várias e o
  // modo estrito recusa. Quem arrasta de um nó desses diz de qual saída.
  const sourceSel = sourceHandleId
    ? `.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source[data-handleid="${sourceHandleId}"]`
    : `.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source`;
  const source = page.locator(sourceSel).first();
  const target = page.locator(`.react-flow__node[data-id="${targetNodeId}"] .react-flow__handle.target`);
  const sBox = await source.boundingBox();
  const tBox = await target.boundingBox();
  if (!sBox || !tBox) throw new Error(`handle não encontrado: ${sourceNodeId} -> ${targetNodeId}`);
  await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sBox.x + sBox.width / 2 + 5, sBox.y + sBox.height / 2 + 5, { steps: 3 });
  await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

async function nodeIdsByPrefix(page: Page, prefix: string): Promise<string[]> {
  const els = await page.locator(`.react-flow__node[data-id^="${prefix}-"]`).all();
  const ids: string[] = [];
  for (const el of els) {
    const id = await el.getAttribute("data-id");
    if (id) ids.push(id);
  }
  return ids;
}

async function moveNodeTo(page: Page, nodeId: string, targetX: number, targetY: number): Promise<void> {
  const card = page.locator(`[data-testid="node-card-${nodeId}"]`);
  const box = await card.boundingBox();
  if (!box) throw new Error(`nó ${nodeId} sem bounding box`);
  const startX = box.x + box.width / 2;
  const startY = box.y + 20;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move((startX + targetX) / 2, (startY + targetY) / 2, { steps: 5 });
  await page.mouse.move(targetX, targetY, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function clickEdge(page: Page, edgeId: string): Promise<void> {
  await page.locator(`[data-testid="rf__edge-${edgeId}"] .react-flow__edge-textbg`).click();
}

async function setEdgeCondition(page: Page, edgeId: string, optionLabel: string): Promise<void> {
  await clickEdge(page, edgeId);
  const edgePanel = page.getByTestId("edge-config-panel");
  await expect(edgePanel).toBeVisible();
  await edgePanel.getByRole("combobox").click();
  await page.getByRole("option", { name: optionLabel, exact: true }).click();
}

interface EnrollmentRow {
  id: string;
  organization_id: string;
  pointer_id: string;
  contact_id: string;
  current_node_id: string;
  status: string;
  outcome: string | null;
  steps_taken: number;
  next_eval_at: string | null;
  completed_at: string | null;
}

test.describe("followup — jornada completa (Task 8.3)", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });

  test.beforeAll(() => {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("silêncio → enroll → trigger→wait→action→classify → resposta → outcome → fila", async ({ page }) => {
    test.setTimeout(300_000);
    expect(creds.admin_totp?.secret, "seed deve gravar admin_totp em .e2e-creds.json").toBeTruthy();
    expect(creds.followup_agent_fixtures, "seed-e2e-followup-agent.ts deve gravar followup_agent_fixtures").toBeTruthy();
    await loginWithTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);

    const stamp = Date.now();

    const flowName = `E2E Jornada ${stamp}`;
    await page.goto("/app/ai/followups");
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/([0-9a-f-]+)$/);
    const flowId = page.url().match(/\/app\/ai\/followups\/([0-9a-f-]+)$/)![1]!;
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-ai_classify").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();

    const triggerId = await page.locator('.react-flow__node[data-id^="trigger-"]').getAttribute("data-id");
    const waitId = await page.locator('.react-flow__node[data-id^="wait-"]').getAttribute("data-id");
    const actionId = await page.locator('.react-flow__node[data-id^="action-"]').getAttribute("data-id");
    const classifyId = await page.locator('.react-flow__node[data-id^="ai_classify-"]').getAttribute("data-id");
    const [endPositivoId, endNoReplyId, endFallbackId] = await nodeIdsByPrefix(page, "end");
    if (!triggerId || !waitId || !actionId || !classifyId || !endPositivoId || !endNoReplyId || !endFallbackId) {
      throw new Error("node ids ausentes após montar a paleta");
    }

    await zoomAte(page, 0.7);
    await page.waitForTimeout(300);

    const canvasBox = await page.getByTestId("flow-canvas").boundingBox();
    if (!canvasBox) throw new Error("flow-canvas sem bounding box");
    const at = (dx: number, dy: number): [number, number] => [canvasBox.x + dx, canvasBox.y + dy];
    await moveNodeTo(page, triggerId, ...at(150, 50));
    await moveNodeTo(page, waitId, ...at(150, 190));
    await moveNodeTo(page, actionId, ...at(150, 330));
    await moveNodeTo(page, classifyId, ...at(150, 470));
    await moveNodeTo(page, endPositivoId, ...at(60, 650));
    await moveNodeTo(page, endNoReplyId, ...at(260, 650));
    await moveNodeTo(page, endFallbackId, ...at(460, 650));

    await page.locator(`[data-testid="node-card-${classifyId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await panel.getByLabel("Classes (comma-separated)").fill("positivo");
    await panel.getByLabel("Classes (comma-separated)").blur();
    // "1 classe", não "1 classes": o card conta em português, e esta linha fixava
    // o plural errado que o produto mostrava.
    await expect(page.locator(`[data-testid="node-card-${classifyId}"]`)).toContainText("1 classe · espera");

    await page.locator(`[data-testid="node-card-${actionId}"]`).click();
    const promptHint = "Pergunte com simpatia se ainda há interesse e ofereça ajuda para fechar.";
    await panel.getByLabel("Instruction for the AI").fill(promptHint);
    await panel.getByLabel("Instruction for the AI").blur();
    await expect(page.locator(`[data-testid="node-card-${actionId}"]`)).toContainText("Pergunte com simpatia");

    await page.locator(`[data-testid="node-card-${endPositivoId}"]`).click();
    await panel.locator("#end-outcome").click();
    await page.getByRole("option", { name: "Converted", exact: true }).click();
    await expect(page.locator(`[data-testid="node-card-${endPositivoId}"]`)).toContainText("Converted");

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);

    // Conecta — ordem fixa os ids das arestas (edge-1..edge-6, contador monotônico).
    await connectHandles(page, triggerId, waitId); // edge-1
    await connectHandles(page, waitId, actionId); // edge-2
    await connectHandles(page, actionId, classifyId);
    await connectHandles(page, classifyId, endPositivoId, "else"); // edge-4 → class_match positivo
    await connectHandles(page, classifyId, endNoReplyId, "else"); // edge-5 → class_match no_reply
    await connectHandles(page, classifyId, endFallbackId, "else"); // edge-6 → always (fica no default)
    await expect(page.locator(".react-flow__edge")).toHaveCount(6);

    await setEdgeCondition(page, "edge-4", "positivo");
    await setEdgeCondition(page, "edge-5", "No response");
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("edge-config-sheet")).toHaveCount(0);

    const trigCfgRes = await page.request.patch(`/api/v1/ai/followup-flows/${flowId}`, {
      data: { trigger_config: { kind: "silence", params: { threshold_minutes: 5 } } },
    });
    expect(trigCfgRes.status()).toBe(200);

    await page.getByTestId("publish-button").click();
    await expect(page.getByText("Flow published.")).toBeVisible();
    await expect(page.locator('[aria-label="status: Ativo"]')).toBeVisible();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "followup-8.3-01-flow-published.png"), fullPage: true });

    let agentId: string | undefined;
    let seed: { contactId: string; contactName: string; conversationId: string; channelSessionId: string } | undefined;

    try {
      runHelper(["prepare-agent-fixtures"]); // credential.validated_at + channel_session=WORKING
      const fixtures = creds.followup_agent_fixtures!;
      const agentName = `E2E Agente Jornada ${stamp}`;
      const createAgentRes = await page.request.post("/api/v1/ai/agents", {
        data: {
          name: agentName,
          version: {
            system_prompt: "Você é um atendente de teste E2E. Responda de forma clara em pt-BR.",
            provider: "anthropic",
            model: "claude-sonnet-4-6",
            credential_id: fixtures.credential_id,
            channel_session_id: fixtures.channel_session_id,
          },
        },
      });
      expect(createAgentRes.status()).toBe(201);
      const { data: created } = (await createAgentRes.json()) as {
        data: { agent: { id: string }; version: { id: string } };
      };
      agentId = created.agent.id;
      const versionId = created.version.id;

      await page.goto(`/app/ai/agents/${agentId}`);
      await expect(page.getByRole("heading", { name: agentName })).toBeVisible();
      const followupHeading = page.getByRole("heading", { name: "Follow-up", exact: true });
      await followupHeading.scrollIntoViewIfNeeded();
      const followupToggle = page.getByLabel("Enable automatic follow-up triggers");
      await followupToggle.click();
      await expect(followupToggle).toBeChecked();
      const flowCheckbox = page.getByLabel(flowName, { exact: true });
      await flowCheckbox.check();
      await expect(flowCheckbox).toBeChecked();
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "followup-8.3-02-agent-followup-section.png"),
        fullPage: true,
      });
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByText(/Rascunho v\d+ salvo\./)).toBeVisible();

      const publishAgentRes = await page.request.post(`/api/v1/ai/agents/${agentId}/publish`, {
        data: { version_id: versionId },
      });
      expect(publishAgentRes.status()).toBe(200);

      // Prova via API (não só UI): a version publicada carrega o pointer.
      const versionRes = await page.request.get(`/api/v1/ai/agents/${agentId}/versions/${versionId}`);
      expect(versionRes.status()).toBe(200);
      const { data: persisted } = (await versionRes.json()) as {
        data: { status: string; followup: { enabled: boolean; flow_pointer_ids: string[] } };
      };
      expect(persisted.status).toBe("published");
      expect(persisted.followup.enabled).toBe(true);
      expect(persisted.followup.flow_pointer_ids).toContain(flowId);

      seed = runHelper(["seed-silent-contact", "5", "jornada"]) as {
        contactId: string;
        contactName: string;
        conversationId: string;
        channelSessionId: string;
      };

      async function tickCron(): Promise<void> {
        const res = await page.request.post("/api/v1/cron/followup-flow-worker", {
          headers: { Authorization: `Bearer ${secret}` },
        });
        expect(res.ok()).toBeTruthy();
      }

      async function pollEnrollment(
        enrollmentId: string,
        predicate: (e: EnrollmentRow) => boolean,
        label: string,
        maxTicks = 15,
      ): Promise<EnrollmentRow> {
        let e = runHelper(["get-enrollment", enrollmentId]) as EnrollmentRow;
        for (let i = 0; i < maxTicks && !predicate(e); i++) {
          await tickCron();
          e = runHelper(["get-enrollment", enrollmentId]) as EnrollmentRow;
        }
        if (!predicate(e)) {
          throw new Error(`pollEnrollment timeout esperando "${label}"; estado atual: ${JSON.stringify(e)}`);
        }
        return e;
      }

      let enrollment: EnrollmentRow | null = null;
      for (let i = 0; i < 10 && !enrollment; i++) {
        await tickCron();
        enrollment = runHelper(["find-enrollment", creds.org_id, flowId, seed.contactId]) as EnrollmentRow | null;
      }
      if (!enrollment) throw new Error("varredura de silêncio não enrollou o contato a tempo");
      // pointer_id/contact_id não precisam de assert: find-enrollment já
      // filtra por eles no SQL (WHERE), não podem divergir independentemente.
      expect(enrollment.current_node_id).toBe(triggerId);
      expect(enrollment.status).toBe("active");
      const enrollmentId = enrollment.id;

      await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });

      await page.goto("/app/ai/followups");
      await page.getByRole("tab", { name: "Queue" }).click();
      await page.getByLabel("Search contact").fill(seed.contactName);
      const queueRow = page
        .locator('[data-testid="queue-row"]', { hasText: seed.contactName })
        .filter({ hasText: flowName });
      await expect(queueRow).toBeVisible();
      await expect(queueRow).toContainText(flowName);
      await expect(queueRow.getByText("Active", { exact: true })).toBeVisible();
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "followup-8.3-03-queue-active.png"),
        fullPage: true,
      });

    await pollEnrollment(enrollmentId, (e) => e.current_node_id === waitId, "trigger→wait");
    await pollEnrollment(
      enrollmentId,
      (e) => e.current_node_id === waitId && e.steps_taken === 2,
      "wait iniciado (next_eval_at em ~5min)",
    );

    runHelper(["fast-forward-enrollment", enrollmentId]); // pula os 5min reais do wait

    await pollEnrollment(enrollmentId, (e) => e.current_node_id === actionId, "wait elapsed → action");
    const atAction = await pollEnrollment(
      enrollmentId,
      (e) => e.current_node_id === actionId && e.steps_taken === 4,
      "action enfileirou o turno (job_queue real)",
    );
    expect(atAction.status).toBe("active");

    const sendJob = runHelper(["find-job", seed.contactId, "send_message"]) as {
      payload: { node_id: string; prompt_hint: string };
    } | null;
    expect(sendJob, "engine deveria ter enfileirado um job_queue real pro nó action").toBeTruthy();
    expect(sendJob!.payload.node_id).toBe(actionId);
    expect(sendJob!.payload.prompt_hint).toBe(promptHint);

    // [INJETADO] — aqui é onde um LLM real geraria a mensagem e o worker
    // chamaria completeTurnForEnrollment('sent') depois de enviar via WAHA.
    runHelper(["complete-turn", creds.org_id, enrollmentId, actionId, JSON.stringify({ kind: "sent" })]);

    const afterSent = runHelper(["get-enrollment", enrollmentId]) as EnrollmentRow;
    expect(afterSent.current_node_id).toBe(classifyId);
    expect(afterSent.status).toBe("active");
    const eventsAfterSent = runHelper(["list-events", enrollmentId]) as string[];
    expect(eventsAfterSent).toContain("action_sent");

    const atClassify = await pollEnrollment(
      enrollmentId,
      (e) => e.status === "waiting_reply" && e.current_node_id === classifyId,
      "ai_classify enfileirou o turno de classificação (job_queue real)",
    );
    expect(atClassify.steps_taken).toBe(6);

    const classifyJob = runHelper(["find-job", seed.contactId, "classify"]) as {
      payload: { node_id: string; classes: string[] };
    } | null;
    expect(classifyJob, "engine deveria ter enfileirado um job_queue real pro nó ai_classify").toBeTruthy();
    expect(classifyJob!.payload.node_id).toBe(classifyId);
    expect(classifyJob!.payload.classes).toEqual(["positivo"]);

    runHelper(["complete-turn", creds.org_id, enrollmentId, classifyId, JSON.stringify({ kind: "awaiting_reply" })]);
    const aindaEsperando = runHelper(["get-enrollment", enrollmentId]) as EnrollmentRow;
    expect(aindaEsperando).toMatchObject({ current_node_id: classifyId, status: "waiting_reply", steps_taken: 6 });
    expect(runHelper(["list-events", enrollmentId]) as string[]).toContain("classify_waiting");

    // [REAL UI] O operador abre o dossiê pela fila (clique no contato) e lê
    // que o fluxo ESPERA a resposta — não que travou.
    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.getByLabel("Search contact").fill(seed.contactName);
    const rowEsperando = page
      .locator('[data-testid="queue-row"]', { hasText: seed.contactName })
      .filter({ hasText: flowName });
    await expect(rowEsperando).toBeVisible({ timeout: 30_000 });
    await rowEsperando.getByTestId("queue-abrir-dossie").click();
    await page.waitForURL(new RegExp(`/app/ai/followups/enrollments/${enrollmentId}`));
    const historia = page.getByTestId("dossie-timeline");
    await expect(historia).toContainText("Waiting for the client's reply", { timeout: 30_000 });
    await expect(historia).toContainText("o fluxo segue sem a resposta");
    await expect(historia).not.toContainText("classify_waiting");
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "followup-8.3-035-dossie-esperando-resposta.png"),
      fullPage: true,
    });

    runHelper([
      "simulate-inbound",
      creds.org_id,
      seed.conversationId,
      seed.contactId,
      seed.channelSessionId,
      "Sim, ainda tenho interesse! Pode me mandar mais detalhes?",
    ]);

    // Drena o event_log real (mesmo cron que produção usa) até a reatividade
    // acordar o enrollment (marker `inbound_woke`, next_eval_at=now).
    let woke = false;
    for (let i = 0; i < 5 && !woke; i++) {
      const drainRes = await page.request.post("/api/v1/cron/event-log-drain", {
        headers: { Authorization: `Bearer ${secret}` },
      });
      expect(drainRes.ok()).toBeTruthy();
      const events = runHelper(["list-events", enrollmentId]) as string[];
      woke = events.includes("inbound_woke");
    }
    expect(woke, "reactivity deveria ter gravado o evento inbound_woke").toBe(true);

    // [INJETADO]
    runHelper([
      "complete-turn",
      creds.org_id,
      enrollmentId,
      classifyId,
      JSON.stringify({ kind: "classified", class: "positivo" }),
    ]);

    const afterClassified = runHelper(["get-enrollment", enrollmentId]) as EnrollmentRow;
    expect(afterClassified.current_node_id).toBe(endPositivoId);
    expect(afterClassified.status).toBe("active");
    const eventsAfterClassified = runHelper(["list-events", enrollmentId]) as string[];
    expect(eventsAfterClassified).toContain("ai_classified");

    const completed = await pollEnrollment(
      enrollmentId,
      (e) => e.status === "completed",
      "end node → outcome converted",
    );
    expect(completed.current_node_id).toBe(endPositivoId);
    expect(completed.outcome).toBe("converted");
    expect(completed.completed_at).toBeTruthy();

      // `goto`, não `reload`: a página aberta agora é o dossiê (passo 6).
      await page.goto("/app/ai/followups");
      await page.getByRole("tab", { name: "Queue" }).click();
      await page.getByLabel("Search contact").fill(seed.contactName);
      const finalRow = page
        .locator('[data-testid="queue-row"]', { hasText: seed.contactName })
        .filter({ hasText: flowName });
      await expect(finalRow).toBeVisible();
      await expect(finalRow.getByText("Completed", { exact: true })).toBeVisible();
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, "followup-8.3-04-queue-completed.png"),
        fullPage: true,
      });
    } finally {
      try {
        await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
      } catch (err) {
        console.error("cleanup: falha ao desativar o fluxo", err);
      }
      try {
        runHelper(["cleanup-flow-enrollments", flowId]);
      } catch (err) {
        console.error("cleanup: falha ao limpar enrollments do pointer", err);
      }
      if (agentId) {
        try {
          await page.request.delete(`/api/v1/ai/agents/${agentId}`);
        } catch (err) {
          console.error("cleanup: falha ao arquivar o agent", err);
        }
      }
      if (seed?.contactId) {
        try {
          runHelper(["cleanup-contact", seed.contactId]);
        } catch (err) {
          console.error("cleanup: falha ao limpar o contato semeado", err);
        }
      }
    }
  });
});
