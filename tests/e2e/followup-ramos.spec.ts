import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

const CREDS_PATH = ".e2e-creds.json";
const ARTIFACTS_DIR = "evidence/followup-vivo";

const DEADLINE = 60_000;

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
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
  await page.waitForURL(/\/app\//, { timeout: DEADLINE });
}

async function call(
  page: Page,
  origem: string,
  destination: string,
  branch?: string,
): Promise<void> {
  const selector = branch
    ? `.react-flow__node[data-id="${origem}"] .react-flow__handle.source[data-handleid="${branch}"]`
    : `.react-flow__node[data-id="${origem}"] .react-flow__handle.source`;
  const source = page.locator(selector).first();
  const target = page.locator(`.react-flow__node[data-id="${destination}"] .react-flow__handle.target`);
  const sBox = await source.boundingBox();
  const tBox = await target.boundingBox();
  if (!sBox || !tBox) throw new Error(`handle não encontrado: ${origem}[${branch}] -> ${destination}`);
  await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sBox.x + sBox.width / 2 + 5, sBox.y + sBox.height / 2 + 5, { steps: 3 });
  await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(200);
}

async function moveIn(page: Page, nodeId: string, x: number, y: number): Promise<void> {
  const card = page.locator(`[data-testid="node-card-${nodeId}"]`);
  const box = await card.boundingBox();
  if (!box) throw new Error(`nó sem bounding box: ${nodeId}`);
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(150);
}

async function idByPrefix(page: Page, prefix: string): Promise<string[]> {
  const els = await page.locator(`.react-flow__node[data-id^="${prefix}-"]`).all();
  const ids: string[] = [];
  for (const el of els) {
    const id = await el.getAttribute("data-id");
    if (id) ids.push(id);
  }
  return ids;
}

async function heightOfCard(page: Page, nodeId: string): Promise<number> {
  return page.locator(`[data-testid="node-card-${nodeId}"]`).evaluate((el) => el.getBoundingClientRect().height);
}

test.describe("condition with several rules — one marble per rule", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });
  test.setTimeout(420_000);

  test("two rules give two separate exits, and two leads follow different paths", async ({ page }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    await login(page, creds.users.manager!.email);

    const nameOfFlow = `E2E Ramos ${Date.now()}`;
    await page.goto("/app/ai/followups");
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    const fieldName = dialog.getByLabel("Name");
    await expect(fieldName).toBeFocused({ timeout: DEADLINE });
    await fieldName.fill(nameOfFlow);
    await expect(fieldName).toHaveValue(nameOfFlow);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible({ timeout: DEADLINE });
    await page.locator("li", { hasText: nameOfFlow }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/, { timeout: DEADLINE });
    const flowId = page.url().split("/").pop()!;
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: DEADLINE });

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-condition").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();

    const [triggerId] = await idByPrefix(page, "trigger");
    const [conditionId] = await idByPrefix(page, "condition");
    const [endVipId, endLateId, endRestId] = await idByPrefix(page, "end");
    if (!triggerId || !conditionId || !endVipId || !endLateId || !endRestId) {
      throw new Error("ids de nó ausentes");
    }

    await zoomAte(page, 0.85);
    await page.waitForTimeout(300);

    const canvas = await page.getByTestId("flow-canvas").boundingBox();
    if (!canvas) throw new Error("canvas sem bounding box");
    const inValue = (dx: number, dy: number): [number, number] => [canvas.x + dx, canvas.y + dy];
    await moveIn(page, triggerId, ...inValue(160, 60));
    await moveIn(page, conditionId, ...inValue(160, 200));
    await moveIn(page, endVipId, ...inValue(560, 130));
    await moveIn(page, endLateId, ...inValue(560, 300));
    await moveIn(page, endRestId, ...inValue(560, 470));

    const heightOfOneSaidaOnly = await heightOfCard(page, triggerId);

    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await expect(panel).toBeVisible({ timeout: DEADLINE });

    await panel.getByRole("combobox", { name: "How the rules decide the path" }).click();
    await page.getByRole("option", { name: "One output per rule" }).click();

    async function fillRule(idx: number, name: string, value: string): Promise<void> {
      await panel.getByLabel(`Nome da saída ${idx + 1}`).fill(name);
      const block = panel.getByTestId(`condition-check-${idx}`);
      await block.getByRole("combobox", { name: "Field" }).click();
      await page.getByRole("option", { name: "Contact tag", exact: true }).click();
      await block.getByRole("combobox", { name: "Operator" }).click();
      await page.getByRole("option", { name: "has the tag", exact: true }).click();
      await block.getByLabel("Value").fill(value);
      await block.getByLabel("Value").blur();
    }

    await fillRule(0, "Tem a etiqueta VIP", "vip");
    await panel.getByRole("button", { name: "Condition", exact: true }).click();
    await fillRule(1, "Tem a etiqueta atrasado", "atrasado");

    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(page.getByTestId("node-config-sheet")).toHaveCount(0);

    const exits = page.locator(`[data-testid^="node-branch-${conditionId}-"]`);
    await expect(exits).toHaveCount(3);
    await expect(page.getByTestId(`node-branch-${conditionId}-regra-1`)).toHaveText("Tem a etiqueta VIP");
    await expect(page.getByTestId(`node-branch-${conditionId}-regra-2`)).toHaveText("Tem a etiqueta atrasado");
    await expect(page.getByTestId(`node-branch-${conditionId}-else`)).toHaveText("None of them");

    const bolinhas = page.locator(`.react-flow__node[data-id="${conditionId}"] .react-flow__handle.source`);
    await expect(bolinhas).toHaveCount(3);
    const yOfBolinhas = await bolinhas.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top)),
    );
    expect(new Set(yOfBolinhas).size, `bolinhas empilhadas no mesmo ponto: ${yOfBolinhas}`).toBe(3);

    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "ramos-01-uma-bolinha-por-regra.png"), fullPage: true });

    const heightWith2Rules = await heightOfCard(page, conditionId);
    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    await expect(panel).toBeVisible({ timeout: DEADLINE });
    for (let i = 2; i < 5; i++) {
      await panel.getByRole("button", { name: "Condition", exact: true }).click();
    }
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(exits).toHaveCount(6);
    const heightWith5Rules = await heightOfCard(page, conditionId);
    console.info(
      `[medida] card: 1 saída = ${heightOfOneSaidaOnly}px · 2 regras = ${heightWith2Rules}px · 5 regras = ${heightWith5Rules}px (${(heightWith5Rules / heightOfOneSaidaOnly).toFixed(2)}x)`,
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "ramos-02-altura-com-5-regras.png"), fullPage: true });
    const costByBranch = (heightWith5Rules - heightOfOneSaidaOnly) / 6;
    expect(costByBranch, `cada ramo custou ${costByBranch.toFixed(1)}px de altura`).toBeLessThan(32);

    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    await expect(panel).toBeVisible({ timeout: DEADLINE });
    for (let i = 0; i < 3; i++) {
      await panel.getByRole("button", { name: "Remove condition" }).last().click();
    }
    await page.locator(".react-flow__pane").click({ position: { x: 20, y: 20 } });
    await expect(exits).toHaveCount(3);

    await call(page, triggerId, conditionId);
    await call(page, conditionId, endVipId, "regra-1");
    await call(page, conditionId, endLateId, "regra-2");
    await call(page, conditionId, endRestId, "else");
    await expect(page.locator(".react-flow__edge")).toHaveCount(4);

    await expect(page.locator(".react-flow__edge", { hasText: "Tem a etiqueta VIP" })).toHaveCount(1);
    await expect(page.locator(".react-flow__edge", { hasText: "Tem a etiqueta atrasado" })).toHaveCount(1);

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("dirty-indicator")).toHaveCount(0, { timeout: DEADLINE });
    await page.getByTestId("publish-button").click();
    await expect(page.getByText("Flow published.")).toBeVisible({ timeout: DEADLINE });
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "ramos-03-publicado.png"), fullPage: true });

    const pipelinesRes = await page.request.get("/api/v1/pipelines");
    expect(pipelinesRes.ok(), `listar funis: ${pipelinesRes.status()}`).toBe(true);
    const pipelines = ((await pipelinesRes.json()) as { data: Array<{ id: string }> }).data;
    const pipelineId = pipelines[0]!.id;
    const nameOfStage = `E2E Ramos ${Date.now()}`;
    const stageRes = await page.request.post(`/api/v1/pipelines/${pipelineId}/stages`, {
      data: { name: nameOfStage },
    });
    expect(stageRes.ok(), `criar etapa: ${stageRes.status()} ${await stageRes.text()}`).toBe(true);
    const pipeline = ((await stageRes.json()) as { data: { etapas: Array<{ id: string; name: string }> } }).data;
    const stageCreated = pipeline.etapas.find((e) => e.name === nameOfStage);
    expect(stageCreated, `etapa "${nameOfStage}" não voltou em ${JSON.stringify(pipeline.etapas)}`).toBeDefined();
    const stageId = stageCreated!.id;

    async function matricular(name: string, label: string): Promise<string> {
      const contactRes = await page.request.post("/api/v1/contacts", { data: { display_name: name } });
      expect(contactRes.ok(), `criar contato ${name}: ${contactRes.status()}`).toBe(true);
      const contactId = ((await contactRes.json()) as { data: { contact: { id: string } } }).data.contact.id;

      const leadRes = await page.request.post("/api/v1/leads", {
        data: {
          pipeline_id: pipelineId,
          stage_id: stageId,
          title: name,
          contact_id: contactId,
          tags: [label],
        },
      });
      expect(leadRes.ok(), `criar lead ${name}: ${leadRes.status()} ${await leadRes.text()}`).toBe(true);

      const registrationRes = await page.request.post("/api/v1/ai/followups/enrollments", {
        data: { pointer_id: flowId, contact_id: contactId },
      });
      expect(registrationRes.ok(), `matricular ${name}: ${registrationRes.status()} ${await registrationRes.text()}`).toBe(true);
      return ((await registrationRes.json()) as { data: { id: string } }).data.id;
    }

    const carimbo = Date.now();
    const registrationVip = await matricular(`E2E Ramos VIP ${carimbo}`, "vip");
    const registrationLate = await matricular(`E2E Ramos Atrasado ${carimbo}`, "atrasado");

    for (let i = 0; i < 4; i++) {
      const tick = await page.request.post("/api/v1/cron/followup-flow-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });
      expect(tick.ok(), `tick ${i + 1}: ${tick.status()} ${await tick.text()}`).toBe(true);
    }

    const listRes = await page.request.get("/api/v1/ai/followups/enrollments");
    expect(listRes.ok(), `listar matrículas: ${listRes.status()}`).toBe(true);
    const list = ((await listRes.json()) as {
      data: Array<{ id: string; current_node_id: string; status: string }>;
    }).data;
    const ofVip = list.find((m) => m.id === registrationVip)!;
    const ofLate = list.find((m) => m.id === registrationLate)!;

    expect(
      ofVip.current_node_id,
      `VIP parou em ${ofVip.current_node_id} (esperado ${endVipId}); atrasado em ${ofLate.current_node_id}`,
    ).toBe(endVipId);
    expect(ofLate.current_node_id).toBe(endLateId);
    expect(ofVip.current_node_id).not.toBe(ofLate.current_node_id);

    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "ramos-04-dois-leads-dois-caminhos.png"), fullPage: true });
  });
});
