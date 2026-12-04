import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "evidence", "followup-vivo");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

const MIN_MINUTES = 10;
const MAX_MINUTES = 360;
const GUIDANCE =
  "O lead pediu retorno ainda hoje, em cerca de meia hora. Volte rápido, dentro do menor prazo possível.";

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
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

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function connectHandles(page: Page, sourceNodeId: string, targetNodeId: string): Promise<void> {
  const TENTATIVAS = 4;
  const source = page.locator(`.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source`);
  const target = page.locator(`.react-flow__node[data-id="${targetNodeId}"] .react-flow__handle.target`);
  const before = await page.locator(".react-flow__edge").count();

  for (let attempt = 1; attempt <= TENTATIVAS; attempt++) {
    const sBox = await source.boundingBox();
    const tBox = await target.boundingBox();
    if (!sBox || !tBox) throw new Error(`handle não encontrado: ${sourceNodeId} -> ${targetNodeId}`);
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sBox.x + sBox.width / 2 + 5, sBox.y + sBox.height / 2 + 5, { steps: 3 });
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    if ((await page.locator(".react-flow__edge").count()) > before) return;
  }
  throw new Error(
    `a aresta ${sourceNodeId} -> ${targetNodeId} não nasceu em ${TENTATIVAS} tentativas — ` +
      `isto não é lentidão, é o gesto não estar chegando ao React Flow`,
  );
}

const DEADLINE_UNDER_LOAD = 60_000;

test.describe("standby node — Adaptive mode must actually decide", () => {
  test.use({ viewport: { width: 1600, height: 900 } });
  test.setTimeout(300_000);

  test("wait configured as Adaptive cannot schedule the maximum", async ({ page }) => {
    const stamp = Date.now();
    const flowName = `E2E Tempo Adaptativo ${stamp}`;
    const contactName = `Cliente Tempo Adaptativo ${stamp}`;

    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    const fieldName = dialog.getByLabel("Name");
    await expect(fieldName).toBeFocused({ timeout: DEADLINE_UNDER_LOAD });
    await fieldName.fill(flowName);
    await expect(fieldName).toHaveValue(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    const flowId = page.url().split("/").pop()!;
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();

    await zoomAte(page, 0.85);

    const triggerId = await page.locator('.react-flow__node[data-id^="trigger-"]').getAttribute("data-id");
    const waitId = await page.locator('.react-flow__node[data-id^="wait-"]').getAttribute("data-id");
    const actionId = await page.locator('.react-flow__node[data-id^="action-"]').getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !waitId || !actionId || !endId) throw new Error("node ids ausentes");

    await connectHandles(page, triggerId, waitId);
    await connectHandles(page, waitId, actionId);
    await connectHandles(page, actionId, endId);
    await expect(page.locator(".react-flow__edge")).toHaveCount(3, { timeout: DEADLINE_UNDER_LOAD });

    await page.locator(`.react-flow__node[data-id="${waitId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await expect(panel).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    await panel.locator("#wait-mode").click();
    await page.getByRole("option", { name: "The AI picks the time" }).click();

    await panel.locator("#wait-min").fill(String(MIN_MINUTES));
    await panel.locator("#wait-max").fill(String(MAX_MINUTES));
    await panel.locator("#wait-guidance").fill(GUIDANCE);

    await expect(panel.locator("#wait-min")).toHaveValue(String(MIN_MINUTES));
    await expect(panel.locator("#wait-max")).toHaveValue(String(MAX_MINUTES));
    await expect(panel.locator("#wait-guidance")).toHaveValue(GUIDANCE);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "tempo-adaptativo-01-a-promessa-da-tela.png"),
      fullPage: true,
    });

    await page.locator(`.react-flow__node[data-id="${actionId}"]`).click();
    await page.getByTestId("node-config-panel").locator("#action-prompt-hint").fill(
      "Retome a conversa com o lead de forma breve e cordial.",
    );

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("dirty-indicator")).toHaveCount(0, { timeout: DEADLINE_UNDER_LOAD });
    await page.getByTestId("publish-button").click();
    await expect(page.getByText("Flow published.")).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });
    await expect(page.getByText("Active", { exact: true }).first()).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });

    const contactRes = await page.request.post("/api/v1/contacts", { data: { display_name: contactName } });
    expect(contactRes.ok(), `criar contato: ${contactRes.status()}`).toBe(true);
    const { data: contact } = (await contactRes.json()) as { data: { contact: { id: string } } };

    const enrollRes = await page.request.post("/api/v1/ai/followups/enrollments", {
      data: { pointer_id: flowId, contact_id: contact.contact.id },
    });
    expect(enrollRes.ok(), `matricular: ${enrollRes.status()} ${await enrollRes.text()}`).toBe(true);
    const { data: registration } = (await enrollRes.json()) as { data: { id: string } };

    const milestoneZero = Date.now();
    for (let i = 0; i < 2; i++) {
      const tick = await page.request.post("/api/v1/cron/followup-flow-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });
      expect(tick.ok(), `tick ${i + 1} do worker: ${tick.status()} ${await tick.text()}`).toBe(true);
    }

    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.getByLabel("Search contact").fill(contactName);
    const row = page.locator('[data-testid="queue-row"]', { hasText: contactName });
    await expect(row).toBeVisible({ timeout: DEADLINE_UNDER_LOAD });
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "tempo-adaptativo-02-o-que-o-motor-agendou.png"),
      fullPage: true,
    });

    const queueRes = await page.request.get(`/api/v1/ai/followups/queue?pointer_id=${flowId}`);
    expect(queueRes.ok(), `ler fila: ${queueRes.status()}`).toBe(true);
    const { data: queue } = (await queueRes.json()) as {
      data: Array<{ id: string; next_fire_at: string | null; node_or_reason: string }>;
    };
    const my = queue.find((r) => r.id === registration.id);
    expect(my, "o enrollment recém-criado não apareceu na fila").toBeTruthy();
    expect(my!.next_fire_at, "enrollment sem próximo disparo — a espera nem foi armada").toBeTruthy();

    const delayMinutes = (Date.parse(my!.next_fire_at!) - milestoneZero) / 60_000;

    expect(
      my!.node_or_reason,
      `O enrollment deveria estar parado no GATILHO pedindo o plano de tempo, e está em ` +
        `"${my!.node_or_reason}". Se já avançou para o nó de espera antes de existir plano, ` +
        `o modo Adaptativo voltou a ser "fixo no máximo".`,
    ).toMatch(/^trigger/);

    expect(
      delayMinutes,
      `A tela prometeu espera ADAPTATIVA entre ${MIN_MINUTES} e ${MAX_MINUTES} min, com a orientação ` +
        `"${GUIDANCE}". O motor agendou para daqui a ${delayMinutes.toFixed(1)} min. ` +
        `Colar no teto (${MAX_MINUTES}) é o comportamento de 'fixo no máximo' — a orientação não muda nada, ` +
        `e o usuário não tem como perceber. Ver lib/followup/node-handlers.ts (case "wait").`,
    ).toBeLessThan(MAX_MINUTES);

    await page.request.post(`/api/v1/ai/followups/enrollments/${registration.id}/cancel`, { data: {} });
    await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
  });
});
