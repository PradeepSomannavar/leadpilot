import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const ARTIFACTS_DIR = path.join(process.cwd(), "e2e-artifacts");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { factor_id: string; secret: string };
  followup_agent_fixtures?: { credential_id: string; channel_session_id: string };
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

let creds = loadCreds();

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginWithTotp(page: Page, email: string, secret: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    const code = generateTotp(secret);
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

test.describe("followup flows — list + creation (Task 6.1)", () => {
  test("manager creates a flow and it appears in the list with the Draft badge", async ({ page }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();
    await page.screenshot({ path: "test-results/followup-6.1-01-list.png", fullPage: true });

    const flowName = `E2E Follow-up ${Date.now()}`;

    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("New follow-up flow")).toBeVisible();
    await page.screenshot({ path: "test-results/followup-6.1-02-dialog-open.png", fullPage: true });

    const nameInput = dialog.getByLabel("Name");
    await expect(nameInput).toBeFocused();
    await nameInput.fill(flowName);
    await page.screenshot({ path: "test-results/followup-6.1-03-name-typed.png", fullPage: true });

    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();

    const card = page.locator("li", { hasText: flowName });
    await expect(card).toBeVisible();
    await expect(card.getByText("Draft", { exact: true })).toBeVisible();
    await page.screenshot({
      path: "test-results/followup-6.1-04-flow-in-list.png",
      fullPage: true,
    });
  });

  test("manager duplicates and renames a flow through the list", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/ai/followups");

    const flowName = `E2E Cópia ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const create = page.getByRole("dialog");
    await create.getByLabel("Name").fill(flowName);
    await create.getByRole("button", { name: "Create flow" }).click();
    await expect(create).not.toBeVisible();

    const original = page.locator("li", { hasText: flowName });
    await original.getByTestId("duplicate-followup-flow").click();

    const copy = page.locator("li", { hasText: `${flowName} (cópia)` });
    await expect(copy).toBeVisible();
    await expect(copy.getByText("Draft", { exact: true })).toBeVisible();

    await copy.getByTestId("rename-followup-flow").click();
    const rename = page.getByRole("dialog", { name: "Rename flow" });
    await expect(rename.getByText("Rename flow")).toBeVisible();
    const field = rename.getByLabel("Name");
    await field.fill(`${flowName} renomeado`);
    await rename.getByRole("button", { name: "Save" }).click();
    await expect(rename).not.toBeVisible();
    await expect(page.locator("li", { hasText: `${flowName} renomeado` })).toBeVisible();
  });

  test("viewer does not see the create flow button (RBAC)", async ({ page }) => {
    await login(page, creds.users.viewer!.email);
    await page.goto("/app/ai/followups");
    await expect(page.getByRole("heading", { name: "Follow-ups" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New flow" })).toHaveCount(0);
  });
});

async function connectHandles(
  page: Page,
  sourceNodeId: string,
  targetNodeId: string,
  sourceHandleId?: string,
): Promise<void> {
  const sourceSel = sourceHandleId
    ? `.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source[data-handleid="${sourceHandleId}"]`
    : `.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source`;
  const source = page.locator(sourceSel).first();
  const target = page.locator(
    `.react-flow__node[data-id="${targetNodeId}"] .react-flow__handle.target`,
  );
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

async function nodeFlowPosition(page: Page, id: string): Promise<{ x: number; y: number }> {
  const style = await page.locator(`.react-flow__node[data-id="${id}"]`).getAttribute("style");
  const m =
    /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(style ?? "") ??
    /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(style ?? "");
  if (!m) throw new Error(`transform ausente em ${id}: ${style}`);
  return { x: Number(m[1]), y: Number(m[2]) };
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

test.describe("followup flow builder — visual canvas (Task 6.2)", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("manager creates a flow, clicks on the line and the React Flow canvas opens", async ({ page }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Builder ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();

    const card = page.locator("li", { hasText: flowName });
    await expect(card).toBeVisible();
    await card.getByRole("link").click();

    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.getByTestId("flow-builder-shell")).toBeVisible();
    await expect(page.getByTestId("flow-canvas")).toBeVisible();
    await expect(page.getByTestId("node-palette")).toBeVisible();
    await expect(page.locator(".react-flow")).toBeVisible();
    await page.screenshot({
      path: "test-results/followup-6.2-01-canvas-empty.png",
      fullPage: true,
    });
  });

  test("add the 4 nodes via palette and connect trigger→wait→action→end", async ({ page }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Connect ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();

    const triggerCard = page.locator('[data-testid^="node-card-trigger-"]');
    const waitCard = page.locator('[data-testid^="node-card-wait-"]');
    const actionCard = page.locator('[data-testid^="node-card-action-"]');
    const endCard = page.locator('[data-testid^="node-card-end-"]');
    await expect(triggerCard).toBeVisible();
    await expect(waitCard).toBeVisible();
    await expect(actionCard).toBeVisible();
    await expect(endCard).toBeVisible();

    await zoomAte(page, 0.85);

    const triggerId = await page
      .locator('.react-flow__node[data-id^="trigger-"]')
      .getAttribute("data-id");
    const waitId = await page
      .locator('.react-flow__node[data-id^="wait-"]')
      .getAttribute("data-id");
    const actionId = await page
      .locator('.react-flow__node[data-id^="action-"]')
      .getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !waitId || !actionId || !endId) throw new Error("node ids ausentes");

    await connectHandles(page, triggerId, waitId);
    await connectHandles(page, waitId, actionId);
    await connectHandles(page, actionId, endId);

    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
    await page.screenshot({ path: "test-results/followup-6.2-02-connected.png", fullPage: true });
  });

  test("Arrange stacks the connected stream top to bottom, to the left of Delete", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Organizar ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();

    await zoomAte(page, 0.85);

    const triggerId = await page
      .locator('.react-flow__node[data-id^="trigger-"]')
      .getAttribute("data-id");
    const waitId = await page
      .locator('.react-flow__node[data-id^="wait-"]')
      .getAttribute("data-id");
    const actionId = await page
      .locator('.react-flow__node[data-id^="action-"]')
      .getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !waitId || !actionId || !endId) throw new Error("node ids ausentes");

    await connectHandles(page, triggerId, waitId);
    await connectHandles(page, waitId, actionId);
    await connectHandles(page, actionId, endId);

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    const organize = page.getByTestId("auto-fit-flow");
    const deleteValue = page.getByTestId("delete-followup-flow");
    await expect(organize).toBeVisible();
    await expect(deleteValue).toBeVisible();
    const organizeBox = await organize.boundingBox();
    const deleteBox = await deleteValue.boundingBox();
    if (!organizeBox || !deleteBox) throw new Error("botões Organizar/Excluir sem bounding box");
    expect(organizeBox.x).toBeLessThan(deleteBox.x);

    await organize.click();
    await expect(page.getByTestId("dirty-indicator")).toBeVisible();
    await page.waitForTimeout(400);

    const t = await nodeFlowPosition(page, triggerId);
    const w = await nodeFlowPosition(page, waitId);
    const a = await nodeFlowPosition(page, actionId);
    const e = await nodeFlowPosition(page, endId);
    expect(t.y).toBeLessThan(w.y);
    expect(w.y).toBeLessThan(a.y);
    expect(a.y).toBeLessThan(e.y);
    expect(Math.abs(t.x - w.x)).toBeLessThanOrEqual(8);
    expect(Math.abs(w.x - a.x)).toBeLessThanOrEqual(8);
    expect(Math.abs(a.x - e.x)).toBeLessThanOrEqual(8);

    await page.screenshot({
      path: "test-results/followup-6.2-organizar-coluna.png",
      fullPage: true,
    });
  });

  test("click on the Wait node and set 10min; click on the Action node and configure the prompt_hint", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Config ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();

    await page.locator('[data-testid^="node-card-wait-"]').click();
    const panel = page.getByTestId("node-config-panel");
    await expect(panel).toBeVisible();
    const durationInput = panel.getByLabel("Duration (minutes)");
    await durationInput.fill("10");
    await durationInput.blur();
    await expect(page.locator('[data-testid^="node-card-wait-"]')).toContainText("10 min");
    await page.screenshot({
      path: "test-results/followup-6.2-03-wait-configured.png",
      fullPage: true,
    });

    await page.locator('[data-testid^="node-card-action-"]').click();
    const promptHint = panel.getByLabel("Instruction for the AI");
    await promptHint.fill("Reforce o benefício e pergunte se ainda tem interesse.");
    await promptHint.blur();
    await expect(page.locator('[data-testid^="node-card-action-"]')).toContainText(
      "Reforce o benefício",
    );
    await page.screenshot({
      path: "test-results/followup-6.2-04-action-configured.png",
      fullPage: true,
    });
  });

  test("full flow: assemble, publish incomplete (422 anchored), fix, publish, reload, rollback disabled", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Acceptance ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/([0-9a-f-]+)$/);
    const flowUrl = page.url();
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();

    await zoomAte(page, 0.85);

    const triggerId = await page
      .locator('.react-flow__node[data-id^="trigger-"]')
      .getAttribute("data-id");
    const waitId = await page
      .locator('.react-flow__node[data-id^="wait-"]')
      .getAttribute("data-id");
    const actionId = await page
      .locator('.react-flow__node[data-id^="action-"]')
      .getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !waitId || !actionId || !endId) throw new Error("node ids ausentes");

    await connectHandles(page, triggerId, waitId);
    await connectHandles(page, waitId, actionId);
    await expect(page.locator(".react-flow__edge")).toHaveCount(2);

    await page.locator(`[data-testid="node-card-${waitId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await panel.getByLabel("Duration (minutes)").fill("10");
    await panel.getByLabel("Duration (minutes)").blur();
    await expect(page.locator(`[data-testid="node-card-${waitId}"]`)).toContainText("10 min");

    await page.locator(`[data-testid="node-card-${actionId}"]`).click();
    await panel
      .getByLabel("Instruction for the AI")
      .fill("Reforce o benefício e pergunte se ainda tem interesse.");
    await panel.getByLabel("Instruction for the AI").blur();
    await expect(page.locator(`[data-testid="node-card-${actionId}"]`)).toContainText(
      "Reforce o benefício",
    );
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);
    await page.screenshot({
      path: "test-results/followup-6.2-05-built-incomplete.png",
      fullPage: true,
    });

    await page.getByTestId("publish-button").click();
    await expect(page.getByText(/reprovado na validação/i)).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${waitId}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${actionId}"]`)).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${endId}"]`)).toBeVisible();
    await page.screenshot({
      path: "test-results/followup-6.2-06-publish-422-anchored.png",
      fullPage: true,
    });

    await connectHandles(page, actionId, endId);
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);

    await page.getByTestId("publish-button").click();
    await expect(page.getByText("Flow published.")).toBeVisible();
    await expect(page.locator('[aria-label="status: Ativo"]')).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${waitId}"]`)).toHaveCount(0);
    await page.screenshot({ path: "test-results/followup-6.2-07-published.png", fullPage: true });

    await page.locator(".react-flow__controls-fitview").click();
    await page.waitForTimeout(400);

    const positionsBefore: Record<string, { x: number; y: number; width: number; height: number }> =
      {};
    for (const id of [triggerId, waitId, actionId, endId]) {
      const box = await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
      if (!box) throw new Error(`nó ${id} sem bounding box antes do reload`);
      positionsBefore[id] = box;
    }

    await page.reload();
    await page.waitForURL(flowUrl);
    await expect(page.locator(".react-flow")).toBeVisible();
    await expect(page.locator('[aria-label="status: Ativo"]')).toBeVisible();
    await expect(page.locator(".react-flow__node")).toHaveCount(4);
    await expect(page.locator(".react-flow__edge")).toHaveCount(3);
    await expect(page.locator(`[data-testid="node-card-${waitId}"]`)).toContainText("10 min");
    await expect(page.locator(`[data-testid="node-card-${actionId}"]`)).toContainText(
      "Reforce o benefício",
    );
    await page.waitForTimeout(400);

    const TOLERANCE_PX = 10;
    for (const id of [triggerId, waitId, actionId, endId]) {
      const box = await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox();
      if (!box) throw new Error(`nó ${id} sem bounding box depois do reload`);
      const before = positionsBefore[id]!;
      expect(Math.abs(box.x - before.x)).toBeLessThanOrEqual(TOLERANCE_PX);
      expect(Math.abs(box.y - before.y)).toBeLessThanOrEqual(TOLERANCE_PX);
    }
    await page.screenshot({
      path: "test-results/followup-6.2-08-reloaded-persisted.png",
      fullPage: true,
    });

    await expect(page.getByTestId("rollback-button")).toBeDisabled();
  });

  test("deletes node by panel and bar; delete edge by panel", async ({ page }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Excluir ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-end").click();
    await expect(page.locator('[data-testid^="node-card-wait-"]')).toBeVisible();
    await expect(page.locator('[data-testid^="node-card-end-"]')).toBeVisible();

    await page.locator('[data-testid^="node-card-wait-"]').click();
    await expect(page.getByTestId("node-config-panel")).toBeVisible();
    await expect(page.getByTestId("delete-selection")).toHaveText("Delete node");
    await page.getByTestId("delete-node").click();
    await expect(page.locator('[data-testid^="node-card-wait-"]')).toHaveCount(0);
    await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);

    await page.locator('[data-testid^="node-card-end-"]').click();
    await expect(page.getByTestId("delete-selection")).toHaveText("Delete node");
    await page.getByTestId("delete-selection").click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toContainText("Delete this node?");
    await expect(page.locator('[data-testid^="node-card-end-"]')).toHaveCount(1);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator('[data-testid^="node-card-end-"]')).toHaveCount(0);

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-end").click();
    await zoomAte(page, 0.85);
    const triggerId = await page
      .locator('.react-flow__node[data-id^="trigger-"]')
      .getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !endId) throw new Error("node ids ausentes");
    await connectHandles(page, triggerId, endId);
    await expect(page.locator(".react-flow__edge")).toHaveCount(1);

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await page.getByTestId("auto-fit-flow").click();
    await page.waitForTimeout(400);

    const edgeId = await page.locator(".react-flow__edge").getAttribute("data-id");
    if (!edgeId) throw new Error("aresta sem id");
    await page.locator(`[data-testid="rf__edge-${edgeId}"] .react-flow__edge-textbg`).click();
    await expect(page.getByTestId("edge-config-panel")).toBeVisible();
    await expect(page.getByTestId("delete-selection")).toHaveText("Delete edge");
    await page.getByTestId("delete-edge").click();
    await expect(page.locator(".react-flow__edge")).toHaveCount(0);
    await expect(page.getByTestId("edge-config-sheet")).toHaveCount(0);
  });
});

test.describe("followup flow builder — edge condition editor / ai_classify (Task 6.3)", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  async function moveNodeTo(
    page: Page,
    nodeId: string,
    targetX: number,
    targetY: number,
  ): Promise<void> {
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

  test("ai_classify only publishes after setting class_match/no_reply/always on outgoing edges", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/ai/followups");
    const flowName = `E2E Classify ${Date.now()}`;
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible();
    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    await expect(page.locator(".react-flow")).toBeVisible();

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-ai_classify").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();

    const triggerId = await page
      .locator('.react-flow__node[data-id^="trigger-"]')
      .getAttribute("data-id");
    const classifyId = await page
      .locator('.react-flow__node[data-id^="ai_classify-"]')
      .getAttribute("data-id");
    const [action1Id, action2Id] = await nodeIdsByPrefix(page, "action");
    const [end1Id, end2Id] = await nodeIdsByPrefix(page, "end");
    if (!triggerId || !classifyId || !action1Id || !action2Id || !end1Id || !end2Id) {
      throw new Error("node ids ausentes");
    }

    await zoomAte(page, 0.7);
    await page.waitForTimeout(300);

    const canvasBox = await page.getByTestId("flow-canvas").boundingBox();
    if (!canvasBox) throw new Error("flow-canvas sem bounding box");
    const at = (dx: number, dy: number): [number, number] => [canvasBox.x + dx, canvasBox.y + dy];
    await moveNodeTo(page, triggerId, ...at(150, 60));
    await moveNodeTo(page, classifyId, ...at(150, 220));
    await moveNodeTo(page, action1Id, ...at(50, 420));
    await moveNodeTo(page, action2Id, ...at(400, 420));
    await moveNodeTo(page, end1Id, ...at(225, 620));
    await moveNodeTo(page, end2Id, ...at(650, 220));

    await page.locator(`[data-testid="node-card-${classifyId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await panel.getByLabel("Classes (comma-separated)").fill("positivo, objecao");
    await panel.getByLabel("Classes (comma-separated)").blur();
    await expect(page.locator(`[data-testid="node-card-${classifyId}"]`)).toContainText(
      "2 classes",
    );

    await page.locator(`[data-testid="node-card-${action1Id}"]`).click();
    await panel
      .getByLabel("Instruction for the AI")
      .fill("Envie uma oferta especial reforçando o interesse.");
    await panel.getByLabel("Instruction for the AI").blur();
    await page.locator(`[data-testid="node-card-${action2Id}"]`).click();
    await panel
      .getByLabel("Instruction for the AI")
      .fill("Pergunte com empatia qual é a objeção específica.");
    await panel.getByLabel("Instruction for the AI").blur();

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);

    await connectHandles(page, triggerId, classifyId);
    await connectHandles(page, classifyId, action1Id, "else");
    await connectHandles(page, classifyId, action2Id, "else");
    await connectHandles(page, classifyId, end1Id, "else");
    await connectHandles(page, classifyId, end2Id, "else");
    await connectHandles(page, action1Id, end1Id);
    await connectHandles(page, action2Id, end1Id);
    await expect(page.locator(".react-flow__edge")).toHaveCount(7);
    await page.screenshot({ path: "test-results/followup-6.3-01-built.png", fullPage: true });

    await page.getByTestId("publish-button").click();
    await expect(page.getByText(/reprovado na validação/i)).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${classifyId}"]`)).toBeVisible();
    await expect(page.locator('[data-testid^="node-error-"]')).toHaveCount(1);
    const classifyErrorText = await page
      .locator(`[data-testid="node-error-${classifyId}"]`)
      .textContent();
    expect(classifyErrorText).toMatch(/class_match|no_reply/i);
    await page.screenshot({
      path: "test-results/followup-6.3-02-publish-422-all-always.png",
      fullPage: true,
    });

    await setEdgeCondition(page, "edge-2", "positivo");
    await setEdgeCondition(page, "edge-3", "objecao");
    await setEdgeCondition(page, "edge-4", "No response");
    await clickEdge(page, "edge-5");
    await expect(page.getByTestId("edge-config-panel").getByRole("combobox")).toContainText(
      "Other cases",
    );

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("edge-config-sheet")).toHaveCount(0);
    await page.screenshot({
      path: "test-results/followup-6.3-03-edges-configured.png",
      fullPage: true,
    });

    await page.getByTestId("publish-button").click();
    await expect(page.getByText("Flow published.")).toBeVisible();
    await expect(page.locator('[aria-label="status: Ativo"]')).toBeVisible();
    await expect(page.locator(`[data-testid="node-error-${classifyId}"]`)).toHaveCount(0);

    await expect(page.getByTestId("rf__edge-edge-2")).toContainText("positivo");
    await expect(page.getByTestId("rf__edge-edge-3")).toContainText("objecao");
    await expect(page.getByTestId("rf__edge-edge-4")).toContainText("No response");
    await expect(page.getByTestId("rf__edge-edge-5")).toContainText("Other cases");
    await page.locator(".react-flow__controls-fitview").click();
    await page.waitForTimeout(400);
    await page.screenshot({
      path: "test-results/followup-6.3-04-published-branching.png",
      fullPage: true,
    });
  });
});

test.describe("followup flow selector in agent editor (Task 7.2)", () => {
  test.beforeAll(() => {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  });

  test("admin links a published flow to the agent, saves it, and persistence is proved via API", async ({
    page,
  }) => {
    expect(creds.admin_totp?.secret, "seed deve gravar admin_totp em .e2e-creds.json").toBeTruthy();
    expect(
      creds.followup_agent_fixtures,
      "seed-e2e-followup-agent.ts deve gravar followup_agent_fixtures",
    ).toBeTruthy();
    await loginWithTotp(page, creds.users.admin!.email, creds.admin_totp!.secret);

    const stamp = Date.now();
    const flowName = `E2E Seletor ${stamp}`;
    const createFlowRes = await page.request.post("/api/v1/ai/followup-flows", {
      data: { name: flowName },
    });
    expect(createFlowRes.status()).toBe(201);
    const { data: flow } = (await createFlowRes.json()) as { data: { id: string } };

    const graph = {
      nodes: [
        { id: "trigger-1", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "end-1",
          type: "end",
          label: "End",
          position: { x: 0, y: 200 },
          config: { outcome: "exhausted" },
        },
      ],
      edges: [
        {
          id: "edge-1",
          source: "trigger-1",
          target: "end-1",
          priority: 0,
          condition: { type: "always" },
        },
      ],
    };
    const patchRes = await page.request.patch(`/api/v1/ai/followup-flows/${flow.id}`, {
      data: { draft_graph: graph },
    });
    expect(patchRes.status()).toBe(200);
    const publishRes = await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/publish`, {
      data: {},
    });
    expect(publishRes.status()).toBe(200);

    const fixtures = creds.followup_agent_fixtures!;
    const agentName = `E2E Agente Follow-up ${stamp}`;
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
      data: {
        agent: { id: string };
        version: {
          id: string;
          followup: {
            enabled: boolean;
            flow_pointer_ids: string[];
            send_window: { start: string; end: string; weekdays: number[] } | null;
          };
        };
      };
    };
    const agentId = created.agent.id;
    const versionId = created.version.id;

    expect(created.version.followup).toEqual({
      enabled: false,
      flow_pointer_ids: [],
      send_window: null,
    });

    await page.goto(`/app/ai/agents/${agentId}`);
    await expect(page.getByRole("heading", { name: agentName })).toBeVisible();

    const followupHeading = page.getByRole("heading", { name: "Follow-up", exact: true });
    await followupHeading.scrollIntoViewIfNeeded();
    await expect(followupHeading).toBeVisible();

    const followupToggle = page.getByLabel("Enable automatic follow-up triggers");
    await expect(followupToggle).not.toBeChecked();
    await followupToggle.click();
    await expect(followupToggle).toBeChecked();

    const flowCheckbox = page.getByLabel(flowName, { exact: true });
    await expect(flowCheckbox).toBeVisible();
    await flowCheckbox.check();
    await expect(flowCheckbox).toBeChecked();
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "followup-7.2-01-flow-selected.png"),
      fullPage: true,
    });

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText(/Rascunho v\d+ salvo\./)).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "followup-7.2-02-saved.png"),
      fullPage: true,
    });

    const versionRes = await page.request.get(`/api/v1/ai/agents/${agentId}/versions/${versionId}`);
    expect(versionRes.status()).toBe(200);
    const { data: persisted } = (await versionRes.json()) as {
      data: { followup: { enabled: boolean; flow_pointer_ids: string[] } };
    };
    expect(persisted.followup.enabled).toBe(true);
    expect(persisted.followup.flow_pointer_ids).toContain(flow.id);

    await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/disable`, { data: {} });
  });
});

test.describe("followup flow builder — trigger control in PublishBar (Task 8.5)", () => {
  test("operator sets the Silence trigger (threshold) via the UI; only offers types with engines; PATCH round-trips", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    const createRes = await page.request.post("/api/v1/ai/followup-flows", {
      data: { name: `E2E Gatilho ${Date.now()}` },
    });
    expect(createRes.status()).toBe(201);
    const { data: flow } = (await createRes.json()) as { data: { id: string } };

    try {
      await page.goto(`/app/ai/followups/${flow.id}`);
      await expect(page.getByTestId("flow-builder-shell")).toBeVisible();

      const triggerButton = page.getByTestId("trigger-config-button");
      await expect(triggerButton).toHaveText("Gatilho: Manual");

      await triggerButton.click();
      const panel = page.getByTestId("trigger-config-panel");
      await expect(panel).toBeVisible();
      await page.screenshot({
        path: "e2e-artifacts/followup-8.5-01-trigger-panel-manual.png",
        fullPage: true,
      });

      const kindSelect = panel.getByRole("combobox");
      await kindSelect.click();
      const OFFERED = [
        "Manual",
        "Silence",
        "Pipeline stage",
        "No-show confirmed by the team",
        "Agent asked for help",
        "Client came back",
        "Lead created",
        "Automation (Webhooks)",
      ];
      for (const name of OFFERED) {
        await expect(page.getByRole("option", { name: name, exact: true })).toBeVisible();
      }
      await expect(page.getByRole("option")).toHaveCount(OFFERED.length);
      await expect(
        page.getByRole("option", { name: /conversation_end|fim do atendimento/i }),
      ).toHaveCount(0);

      await page.getByRole("option", { name: "Silence", exact: true }).click();
      await expect(panel.getByLabel("Minutes of silence")).toBeVisible();

      const thresholdInput = panel.getByLabel("Minutes of silence");
      await thresholdInput.fill("45");

      const saveButton = panel.getByTestId("trigger-config-save");
      await expect(saveButton).toBeEnabled();
      await page.screenshot({
        path: "e2e-artifacts/followup-8.5-02-trigger-silence-filled.png",
        fullPage: true,
      });
      await saveButton.click();

      await expect(page.getByText("Trigger updated.")).toBeVisible();
      await expect(triggerButton).toHaveText("Gatilho: Silêncio (45 min)");
      await page.screenshot({
        path: "e2e-artifacts/followup-8.5-03-trigger-saved.png",
        fullPage: true,
      });

      await page.reload();
      await expect(page.getByTestId("trigger-config-button")).toHaveText(
        "Gatilho: Silêncio (45 min)",
      );

      const getRes = await page.request.get(`/api/v1/ai/followup-flows/${flow.id}`);
      expect(getRes.status()).toBe(200);
      const { data: persisted } = (await getRes.json()) as {
        data: { trigger_config: { kind: string; params?: { threshold_minutes?: number } } };
      };
      expect(persisted.trigger_config.kind).toBe("silence");
      expect(persisted.trigger_config.params?.threshold_minutes).toBe(45);
    } finally {
      await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/disable`, { data: {} });
    }
  });
});

test.describe("followup flow builder — wait only ends during business hours", () => {
  test("turn on the time on hold, save, reload and change the duration without losing the time", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    const evidence = path.join(process.cwd(), "evidence", "espera-so-em-horario-comercial");
    fs.mkdirSync(evidence, { recursive: true });

    const createRes = await page.request.post("/api/v1/ai/followup-flows", {
      data: { name: `E2E Espera horário ${Date.now()}` },
    });
    expect(createRes.status()).toBe(201);
    const { data: flow } = (await createRes.json()) as { data: { id: string } };

    try {
      await page.goto(`/app/ai/followups/${flow.id}`);
      await expect(page.locator(".react-flow")).toBeVisible();
      await page.getByTestId("palette-add-trigger").click();
      await page.getByTestId("palette-add-wait").click();
      await page.getByTestId("palette-add-end").click();

      const card = page.locator('[data-testid^="node-card-wait-"]');
      await card.click();
      const panel = page.getByTestId("node-config-panel");
      await expect(panel).toBeVisible();
      const duration = panel.getByLabel("Duration (minutes)");
      await duration.fill("1440");
      await duration.blur();

      const key = panel.getByRole("switch", { name: "Only end the wait during business hours" });
      await expect(key).not.toBeChecked();
      await key.click();
      await expect(key).toBeChecked();
      await panel.getByLabel("Start").fill("10:00");
      await panel.getByLabel("End").fill("16:00");
      const saturday = panel.getByRole("button", { name: "Sat", exact: true });
      await expect(saturday).toHaveAttribute("aria-pressed", "false");
      await saturday.click();
      await expect(saturday).toHaveAttribute("aria-pressed", "true");
      await expect(panel.getByRole("button", { name: "Sun", exact: true })).toHaveAttribute("aria-pressed", "false");

      await expect(card).toContainText("1440 min");
      await expect(card).toContainText("business hours only");
      await page.screenshot({ path: path.join(evidence, "01-horario-ligado.png"), fullPage: true });

      const save = page.getByRole("button", { name: "Save", exact: true });
      await save.click();
      await expect(save).toBeDisabled();

      await page.reload();
      await expect(page.locator(".react-flow")).toBeVisible();
      await page.locator('[data-testid^="node-card-wait-"]').click();
      const panel2 = page.getByTestId("node-config-panel");
      await expect(panel2.getByRole("switch", { name: "Only end the wait during business hours" })).toBeChecked();
      await expect(panel2.getByLabel("Start")).toHaveValue("10:00");
      await expect(panel2.getByLabel("End")).toHaveValue("16:00");
      await expect(panel2.getByRole("button", { name: "Sat", exact: true })).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: path.join(evidence, "02-recarregado.png"), fullPage: true });

      const duration2 = panel2.getByLabel("Duration (minutes)");
      await duration2.fill("2880");
      await duration2.blur();
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

      const getRes = await page.request.get(`/api/v1/ai/followup-flows/${flow.id}`);
      expect(getRes.status()).toBe(200);
      const { data: persisted } = (await getRes.json()) as {
        data: { draft_graph: { nodes: Array<{ type: string; config: Record<string, unknown> }> } };
      };
      const wait = persisted.draft_graph.nodes.find((n) => n.type === "wait");
      expect(wait?.config).toEqual({
        mode: "fixed",
        duration_ms: 2880 * 60_000,
        ate_o_horario: { start: "10:00", end: "16:00", weekdays: [1, 2, 3, 4, 5, 6] },
      });
    } finally {
      await page.request.post(`/api/v1/ai/followup-flows/${flow.id}/disable`, { data: {} });
    }
  });
});
