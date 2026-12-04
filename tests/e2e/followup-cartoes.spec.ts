import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

const CREDS_PATH = ".e2e-creds.json";
const ARTIFACTS_DIR = "evidence/followup-cartoes";
const DEADLINE = 60_000;
const UUID_RX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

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

async function newFlow(page: Page, name: string): Promise<string> {
  await page.goto("/app/ai/followups");
  await page.getByRole("button", { name: "New flow" }).click();
  const dialog = page.getByRole("dialog");
  const fieldName = dialog.getByLabel("Name");
  await expect(fieldName).toBeFocused({ timeout: DEADLINE });
  await fieldName.fill(name);
  await dialog.getByRole("button", { name: "Create flow" }).click();
  await expect(dialog).not.toBeVisible({ timeout: DEADLINE });
  await page.locator("li", { hasText: name }).getByRole("link").click();
  await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/, { timeout: DEADLINE });
  await expect(page.locator(".react-flow")).toBeVisible({ timeout: DEADLINE });
  return page.url().split("/").pop()!;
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

async function moveIn(page: Page, nodeId: string, x: number, y: number): Promise<void> {
  const card = page.locator(`[data-testid="node-card-${nodeId}"]`);
  const close = (b: { x: number; y: number; width: number } | null): boolean =>
    !!b && Math.abs(b.x + b.width / 2 - x) < 20 && Math.abs(b.y + 12 - y) < 20;
  let box = await card.boundingBox();
  if (!box) throw new Error(`nó sem bounding box: ${nodeId}`);
  for (let attempt = 0; attempt < 3 && !close(box); attempt++) {
    if (!box) throw new Error(`nó sem bounding box: ${nodeId}`);
    const viewport = page.viewportSize();
    const catches = { x: box.x + box.width / 2, y: box.y + 12 };
    if (viewport && (catches.x > viewport.width || catches.y > viewport.height || catches.x < 0 || catches.y < 0)) {
      throw new Error(`o nó ${nodeId} está fora da janela (${JSON.stringify(catches)}): o arrasto não teria o que pegar`);
    }
    await page.mouse.move(catches.x, catches.y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 10 });
    await page.mouse.move(x, y);
    await page.mouse.up();
    await page.waitForTimeout(150);
    box = await card.boundingBox();
  }
  expect(close(box), `o nó ${nodeId} não chegou a (${x}, ${y}): está em ${JSON.stringify(box)}`).toBe(true);
}

async function call(page: Page, origem: string, destination: string, branch?: string): Promise<void> {
  const selector = branch
    ? `.react-flow__node[data-id="${origem}"] .react-flow__handle.source[data-handleid="${branch}"]`
    : `.react-flow__node[data-id="${origem}"] .react-flow__handle.source`;
  const edges = page.locator(".react-flow__edge");
  const before = await edges.count();

  for (const steps of [12, 24]) {
    if ((await edges.count()) > before) return;
    const source = page.locator(selector).first();
    const target = page.locator(`.react-flow__node[data-id="${destination}"] .react-flow__handle.target`);
    const sBox = await source.boundingBox();
    const tBox = await target.boundingBox();
    if (!sBox || !tBox) throw new Error(`handle não encontrado: ${origem}[${branch}] -> ${destination}`);
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sBox.x + sBox.width / 2 + 5, sBox.y + sBox.height / 2 + 5, { steps: 3 });
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: steps });
    await page.mouse.up();
    try {
      await expect(
        edges,
        `a ligação ${origem}[${branch ?? "saída única"}] → ${destination} não virou aresta`,
      ).toHaveCount(before + 1, { timeout: 8_000 });
      return;
    } catch {
      // second attempt; if it also fails to create the edge, the error below says
      // exactly what was missing, instead of reappearing as a Publish refusal.
    }
  }
  throw new Error(
    `a ligação ${origem}[${branch ?? "saída única"}] → ${destination} não virou aresta em duas ` +
      `tentativas (o canvas continua com ${before}) — o gesto não chegou ao React Flow, ` +
      `e a falha do Publicar logo abaixo seria do instrumento, não do produto`,
  );
}

async function publishERequireSuccess(page: Page): Promise<void> {
  await page.getByTestId("publish-button").click();
  const toast = page.getByText("Flow published.");
  const refusal = page.locator('[data-testid^="node-error-"]').first();
  await expect
    .poll(
      async () =>
        (await toast.count()) > 0 ? "publicado" : (await refusal.count()) > 0 ? "recusado" : "esperando",
      { timeout: DEADLINE, message: "nem o toast de publicado nem um motivo ancorado no nó apareceram" },
    )
    .not.toBe("esperando");
  if ((await refusal.count()) > 0) {
    throw new Error(`o publish RECUSOU o fluxo: ${(await refusal.textContent())?.trim()}`);
  }
  await expect(toast).toBeVisible({ timeout: DEADLINE });
}

async function cortes(page: Page, selector: string): Promise<Array<{ texto: string; w: [number, number]; h: [number, number] }>> {
  return page.locator(selector).evaluateAll((els) =>
    els
      .map((el) => ({
        texto: el.textContent ?? "",
        w: [el.scrollWidth, el.clientWidth] as [number, number],
        h: [el.scrollHeight, el.clientHeight] as [number, number],
      }))


      .filter((m) => m.w[0] > m.w[1] + 1 || m.h[0] > m.h[1] + 1),
  );
}

async function closePanel(page: Page): Promise<void> {
  await page
    .waitForFunction(() => document.body.style.pointerEvents !== "none", null, { timeout: 15_000 })
    .catch(() => {});
  await page.locator(".react-flow__pane").click({ position: { x: 30, y: 420 } });
  await expect(page.getByTestId("node-config-sheet")).toHaveCount(0, { timeout: DEADLINE });
}

async function createStage(page: Page, name: string): Promise<{ funilId: string; etapaId: string; funilNome: string }> {
  const pipelinesRes = await page.request.get("/api/v1/pipelines");
  expect(pipelinesRes.ok(), `listar funis: ${pipelinesRes.status()}`).toBe(true);
  const pipelines = ((await pipelinesRes.json()) as { data: Array<{ id: string; name: string }> }).data;
  const pipeline = pipelines[0]!;
  const res = await page.request.post(`/api/v1/pipelines/${pipeline.id}/stages`, { data: { name: name } });
  expect(res.ok(), `criar etapa: ${res.status()} ${await res.text()}`).toBe(true);
  const date = ((await res.json()) as { data: { etapas: Array<{ id: string; name: string }> } }).data;
  const stage = date.etapas.find((e) => e.name === name);
  expect(stage, `etapa "${name}" não voltou`).toBeDefined();
  return { funilId: pipeline.id, etapaId: stage!.id, funilNome: pipeline.name };
}

test.describe("the node card tells you what the engine does", () => {
  test.use({ viewport: { width: 1600, height: 1000 } });
  test.setTimeout(420_000);

  test("step rule by name, full text on card and publish that refuses empty rule", async ({ page }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    await login(page, creds.users.manager!.email);

    const carimbo = Date.now();
    const { etapaId: stageIdLocal, funilNome: pipelineName } = await createStage(page, `E2E Cartões ${carimbo}`);
    const nameOfStage = `E2E Cartões ${carimbo} · ${pipelineName}`;

    await newFlow(page, `E2E Cartões ${carimbo}`);
    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-condition").click();
    await page.getByTestId("palette-add-ai_classify").click();
    await page.getByTestId("palette-add-repeat").click();

    const [conditionId] = await idByPrefix(page, "condition");
    const [classifyId] = await idByPrefix(page, "ai_classify");
    const [repeatId] = await idByPrefix(page, "repeat");
    if (!conditionId || !classifyId || !repeatId) throw new Error("ids de nó ausentes");

    await zoomAte(page, 1);
    const canvas = await page.getByTestId("flow-canvas").boundingBox();
    if (!canvas) throw new Error("canvas sem bounding box");
    await moveIn(page, conditionId, canvas.x + 300, canvas.y + 150);
    await moveIn(page, classifyId, canvas.x + 800, canvas.y + 150);
    await moveIn(page, repeatId, canvas.x + 800, canvas.y + 500);

    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await expect(panel).toBeVisible({ timeout: DEADLINE });

    await panel.getByRole("combobox", { name: "How the rules decide the path" }).click();
    await page.getByRole("option", { name: "One output per rule" }).click();

    const rule1 = panel.getByTestId("condition-check-0");
    await rule1.getByRole("combobox", { name: "Value" }).click();
    await page.getByRole("option", { name: nameOfStage }).click();
    await expect(panel).toContainText(`O lead está na etapa “${nameOfStage}”`);

    await panel.getByRole("button", { name: "Condition", exact: true }).click();
    const rule2 = panel.getByTestId("condition-check-1");
    await rule2.getByRole("combobox", { name: "Field" }).click();
    await page.getByRole("option", { name: "Steps already taken in the flow", exact: true }).click();
    await rule2.getByRole("combobox", { name: "Operator" }).click();
    await page.getByRole("option", { name: "is at least", exact: true }).click();
    await rule2.getByLabel("Value").fill("3");
    await rule2.getByLabel("Value").blur();

    await closePanel(page);

    const cardCondition = page.locator(`[data-testid="node-card-${conditionId}"]`);
    await expect(page.getByTestId(`node-branch-${conditionId}-regra-1`)).toHaveText(
      `O lead está na etapa “${nameOfStage}”`,
    );
    await expect(page.getByTestId(`node-branch-${conditionId}-regra-2`)).toHaveText(
      "O fluxo já deu pelo menos 3 passos",
    );
    await expect(page.getByTestId(`node-branch-${conditionId}-else`)).toHaveText("None of them");
    expect(await cardCondition.textContent(), "o identificador da etapa não pode chegar à tela").not.toMatch(UUID_RX);
    await expect(page.locator(`[data-testid^="node-branch-${conditionId}-"][data-regra-sem-etapa]`)).toHaveCount(0);

    await expect(page.locator(`[data-testid="node-card-${classifyId}"]`)).toContainText("2 classes · espera 15 min");
    await expect(page.getByTestId(`node-branch-${classifyId}-Interessado`)).toHaveText("Interessado");
    await expect(page.getByTestId(`node-branch-${classifyId}-no_reply`)).toHaveText("No response");
    await expect(page.getByTestId(`node-branch-${classifyId}-else`)).toHaveText("Other cases");
    await expect(page.locator(`[data-testid="node-card-${repeatId}"]`)).toContainText("até 12 voltas");
    await expect(page.getByTestId(`node-branch-${repeatId}-else`)).toHaveText("Other cases");
    for (const cardLocal of [conditionId, classifyId, repeatId]) {
      expect(await page.locator(`[data-testid="node-card-${cardLocal}"]`).textContent()).not.toMatch(/\bgrace\b/i);
    }

    const cortados = await cortes(page, '[data-testid^="node-card-"] p, [data-testid^="node-branch-"] span:not([aria-hidden])');
    expect(cortados, `texto cortado no cartão: ${JSON.stringify(cortados)}`).toEqual([]);

    await call(page, (await idByPrefix(page, "trigger"))[0]!, conditionId);
    const traco = await page
      .locator(".react-flow__edge-path")
      .first()
      .evaluate((el) => getComputedStyle(el).stroke);
    expect(traco, "a aresta ficou no cinza padrão do XYFlow").not.toBe("rgb(177, 177, 183)");

    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "cartoes-01-regra-de-etapa-pelo-nome.png"), fullPage: true });

    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    await expect(panel).toBeVisible({ timeout: DEADLINE });
    await panel.getByRole("button", { name: "Condition", exact: true }).click();
    await closePanel(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("dirty-indicator")).toHaveCount(0, { timeout: DEADLINE });
    await page.getByTestId("publish-button").click();
    await expect(page.locator(`[data-testid="node-error-${conditionId}"]`)).toBeVisible({ timeout: DEADLINE });
    await expect(page.locator(`[data-testid="node-card-${conditionId}"]`)).toHaveAttribute(
      "title",
      /Regra 3 sem valor/,
      { timeout: DEADLINE },
    );
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "cartoes-02-regra-sem-valor-nao-publica.png"), fullPage: true });
  });

  test("the consequence: the lead in the chosen stage leaves through the exit of that rule", async ({ page }) => {
    fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
    await login(page, creds.users.manager!.email);

    const carimbo = Date.now();
    const { funilId: pipelineId, etapaId: stageIdLocal, funilNome: pipelineName } = await createStage(page, `E2E Etapa ${carimbo}`);
    const nameOfStage = `E2E Etapa ${carimbo} · ${pipelineName}`;
    const flowId = await newFlow(page, `E2E Etapa ${carimbo}`);

    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-condition").click();
    await page.getByTestId("palette-add-end").click();
    await page.getByTestId("palette-add-end").click();
    const [triggerId] = await idByPrefix(page, "trigger");
    const [conditionId] = await idByPrefix(page, "condition");
    const [endOfStage, endOfRest] = await idByPrefix(page, "end");
    if (!triggerId || !conditionId || !endOfStage || !endOfRest) throw new Error("ids de nó ausentes");

    await zoomAte(page, 1);
    const canvas = await page.getByTestId("flow-canvas").boundingBox();
    if (!canvas) throw new Error("canvas sem bounding box");
    await moveIn(page, triggerId, canvas.x + 200, canvas.y + 80);
    await moveIn(page, conditionId, canvas.x + 200, canvas.y + 240);
    await moveIn(page, endOfStage, canvas.x + 600, canvas.y + 180);
    await moveIn(page, endOfRest, canvas.x + 600, canvas.y + 380);

    await page.locator(`[data-testid="node-card-${conditionId}"]`).click();
    const panel = page.getByTestId("node-config-panel");
    await expect(panel).toBeVisible({ timeout: DEADLINE });
    await panel.getByRole("combobox", { name: "How the rules decide the path" }).click();
    await page.getByRole("option", { name: "One output per rule" }).click();
    await panel.getByTestId("condition-check-0").getByRole("combobox", { name: "Value" }).click();
    await page.getByRole("option", { name: nameOfStage }).click();
    await closePanel(page);

    await call(page, triggerId, conditionId);
    await call(page, conditionId, endOfStage, "regra-1");
    await call(page, conditionId, endOfRest, "else");

    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("dirty-indicator")).toHaveCount(0, { timeout: DEADLINE });
    await publishERequireSuccess(page);

    async function matricular(name: string, stageId: string): Promise<string> {
      const contactRes = await page.request.post("/api/v1/contacts", { data: { display_name: name } });
      expect(contactRes.ok(), `criar contato: ${contactRes.status()}`).toBe(true);
      const contactId = ((await contactRes.json()) as { data: { contact: { id: string } } }).data.contact.id;
      const leadRes = await page.request.post("/api/v1/leads", {
        data: { pipeline_id: pipelineId, stage_id: stageId, title: name, contact_id: contactId },
      });
      expect(leadRes.ok(), `criar lead: ${leadRes.status()} ${await leadRes.text()}`).toBe(true);
      const res = await page.request.post("/api/v1/ai/followups/enrollments", {
        data: { pointer_id: flowId, contact_id: contactId },
      });
      expect(res.ok(), `matricular: ${res.status()} ${await res.text()}`).toBe(true);
      return ((await res.json()) as { data: { id: string } }).data.id;
    }

    const otherStage = await createStage(page, `E2E Outra ${carimbo}`);
    const inStage = await matricular(`E2E na etapa ${carimbo}`, stageIdLocal);
    const outOfStage = await matricular(`E2E fora da etapa ${carimbo}`, otherStage.etapaId);

    for (let i = 0; i < 4; i++) {
      const tick = await page.request.post("/api/v1/cron/followup-flow-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });
      expect(tick.ok(), `tick ${i + 1}: ${tick.status()} ${await tick.text()}`).toBe(true);
    }

    const listRes = await page.request.get("/api/v1/ai/followups/enrollments");
    expect(listRes.ok()).toBe(true);
    const list = ((await listRes.json()) as { data: Array<{ id: string; current_node_id: string }> }).data;
    const ofOfStage = list.find((m) => m.id === inStage)!;
    const ofRest = list.find((m) => m.id === outOfStage)!;

    expect(
      ofOfStage.current_node_id,
      `na etapa parou em ${ofOfStage.current_node_id} (esperado ${endOfStage})`,
    ).toBe(endOfStage);
    expect(ofRest.current_node_id).toBe(endOfRest);

    await page.goto(`/app/ai/followups/${flowId}`);
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: DEADLINE });
    await page.screenshot({ path: path.join(ARTIFACTS_DIR, "cartoes-03-dois-leads-duas-saidas.png"), fullPage: true });
  });
});
