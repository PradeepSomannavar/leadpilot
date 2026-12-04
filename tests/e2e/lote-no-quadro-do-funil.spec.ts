import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/lote-no-funil");
const EVIDENCE_TAP =
  process.env.E2E_EVIDENCIA_TOQUE ?? path.join(process.cwd(), "evidence/excluir-card-no-toque");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;
const SUFFIX = `${Date.now()}`.slice(-7);
const NAME_OF_PIPELINE = `Lote E2E ${SUFFIX}`;
const HOWMANY = 9;
const TITULO = (i: number) => `Lote ${SUFFIX} card ${String(i).padStart(2, "0")}`;
const TITULO_ANCORADO = `Lote ${SUFFIX} ja estava no destino`;

let pipelineId = "";
let stageOrigemId = "";
let stageDestinationId = "";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

function listOfStage(page: Page, stageId: string): Locator {
  return page.locator(`[data-rfd-droppable-id="${stageId}"]`);
}

function column(page: Page, stageId: string): Locator {
  return listOfStage(page, stageId).locator("xpath=..");
}

function boxOfCard(page: Page, titulo: string): Locator {
  return page.getByRole("checkbox", { name: `Selecionar: ${titulo}` });
}

async function tagged(page: Page): Promise<string[]> {
  const saida: string[] = [];
  for (let i = 1; i <= HOWMANY; i++) {
    const box = boxOfCard(page, TITULO(i));
    if ((await box.count()) === 0) continue;
    if (await box.isChecked()) saida.push(TITULO(i));
  }
  return saida;
}

async function orderInStage(page: Page, stageId: string): Promise<string[]> {
  const titles = await listOfStage(page, stageId).locator("h3").allInnerTexts();
  return titles.map((x) => x.trim()).filter((x) => x.startsWith(`Lote ${SUFFIX}`));
}

async function orderInDatabase(stageId: string): Promise<string[]> {
  const { data: date, error } = await admin
    .from("crm_leads")
    .select("title, position_in_stage")
    .eq("stage_id", stageId)
    .order("position_in_stage", { ascending: true });
  if (error) throw new Error(`ordem no banco: ${error.message}`);
  return ((date ?? []) as { title: string }[]).map((l) => l.title);
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", "Lote E2E %");
  const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
  await admin.from("crm_leads").delete().in("pipeline_id", ids);
  await admin.from("crm_stages").delete().in("pipeline_id", ids);
  await admin.from("crm_pipelines").delete().in("id", ids);
}

test.describe("Funnel board — act on multiple cards at once", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await cleanFixtures();

    const { data: pipeline, error: errorPipeline } = await admin
      .from("crm_pipelines")
      .insert({
        organization_id: creds.org_id,
        name: NAME_OF_PIPELINE,
        slug: `lote-e2e-${SUFFIX}`,
      })
      .select("id")
      .single();
    if (errorPipeline) throw new Error(`funil: ${errorPipeline.message}`);
    pipelineId = (pipeline as { id: string }).id;

    for (const [name, position] of [
      ["Source", 1000],
      ["Destino", 2000],
    ] as [string, number][]) {
      const { data: date, error } = await admin
        .from("crm_stages")
        .insert({
          organization_id: creds.org_id,
          pipeline_id: pipelineId,
          name: name,
          slug: `${name.toLowerCase()}-${SUFFIX}`,
          position: position,
        })
        .select("id")
        .single();
      if (error) throw new Error(`etapa ${name}: ${error.message}`);
      if (name === "Source") stageOrigemId = (date as { id: string }).id;
      else stageDestinationId = (date as { id: string }).id;
    }

    const rows = Array.from({ length: HOWMANY }, (_, i) => ({
      organization_id: creds.org_id,
      pipeline_id: pipelineId,
      stage_id: stageOrigemId,
      title: TITULO(i + 1),
      position_in_stage: (i + 1) * 1000,
      source: "manual",
    }));
    rows.push({
      organization_id: creds.org_id,
      pipeline_id: pipelineId,
      stage_id: stageDestinationId,
      title: TITULO_ANCORADO,
      position_in_stage: 5000,
      source: "manual",
    });
    const { error: errorLeads } = await admin.from("crm_leads").insert(rows);
    if (errorLeads) throw new Error(`leads: ${errorLeads.message}`);
  });

  test.afterAll(async () => {
    await cleanFixtures();
  });

  test("each card has a box, and it is findable — it's not modifier folklore", async ({
    page,
  }) => {
    const errorsOfConsole: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errorsOfConsole.push(m.text());
    });

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    for (let i = 1; i <= HOWMANY; i++) {
      await expect(boxOfCard(page, TITULO(i))).toHaveCount(1);
    }

    const first = boxOfCard(page, TITULO(1));
    const opacityInRepouso = await first.evaluate((el) =>
      Number(getComputedStyle(el).opacity),
    );
    await page.getByText(TITULO(1), { exact: true }).hover();
    await page.waitForTimeout(300);
    const opacityInHover = await first.evaluate((el) => Number(getComputedStyle(el).opacity));
    expect(
      opacityInHover,
      `caixa invisível mesmo com o mouse em cima (repouso ${opacityInRepouso}, hover ${opacityInHover})`,
    ).toBeGreaterThan(0.9);

    await capture(page, "01-quadro-com-caixas");

    const inesperados = errorsOfConsole.filter(
      (e) => !/favicon|ResizeObserver|Download the React DevTools/i.test(e),
    );
    expect(inesperados, `erros de console: ${inesperados.join(" | ")}`).toEqual([]);
  });

  test("the step box has the third state: indeterminate when it is partial", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    const boxOfStage = page.getByRole("checkbox", { name: /(Selecionar|Desmarcar) todos em Origem/ });
    await expect(boxOfStage).toHaveCount(1);

    expect(await boxOfStage.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
    expect(await boxOfStage.isChecked()).toBe(false);

    await boxOfCard(page, TITULO(1)).click();
    await expect(boxOfCard(page, TITULO(1))).toBeChecked();
    expect(
      await boxOfStage.evaluate((el) => (el as HTMLInputElement).indeterminate),
      "seleção parcial precisa ser visualmente diferente de nenhuma e de todas",
    ).toBe(true);
    expect(await boxOfStage.isChecked()).toBe(false);
    await capture(page, "02-etapa-indeterminada");

    await boxOfStage.click();
    await expect(boxOfStage).toBeChecked();
    expect(await boxOfStage.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
    expect((await tagged(page)).length, "a etapa inteira, de uma vez").toBe(HOWMANY);
    await capture(page, "03-etapa-inteira");

    await boxOfStage.click();
    expect((await tagged(page)).length).toBe(0);
    expect(await boxOfStage.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(false);
  });

  test("shift+click selects the visible TRACK; ctrl+click marks one by one without opening the dossier", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    await boxOfCard(page, TITULO(2)).click();
    await page.getByText(TITULO(5), { exact: true }).click({ modifiers: ["Shift"] });

    const range = await tagged(page);
    expect(range, "a faixa é o que está ENTRE os dois na tela, inclusive").toEqual([
      TITULO(2),
      TITULO(3),
      TITULO(4),
      TITULO(5),
    ]);
    await capture(page, "04-faixa-do-shift");

    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByText(TITULO(8), { exact: true }).click({ modifiers: ["ControlOrMeta"] });
    expect(await tagged(page)).toEqual([
      TITULO(2),
      TITULO(3),
      TITULO(4),
      TITULO(5),
      TITULO(8),
    ]);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByText(TITULO(8), { exact: true }).click({ modifiers: ["ControlOrMeta"] });
    expect(await tagged(page)).toEqual([TITULO(2), TITULO(3), TITULO(4), TITULO(5)]);
  });

  test("the \"n/total\" count of the step and the bar match what is marked", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    const columnOrigem = column(page, stageOrigemId);
    await expect(columnOrigem.getByText(String(HOWMANY), { exact: true }).first()).toBeVisible();

    await boxOfCard(page, TITULO(1)).click();
    await page.getByText(TITULO(4), { exact: true }).click({ modifiers: ["Shift"] });

    const howManyTagged = (await tagged(page)).length;
    expect(howManyTagged).toBe(4);

    await expect(
      columnOrigem.getByText(`${howManyTagged}/${HOWMANY}`, { exact: true }),
      "a contagem da etapa precisa bater com as caixas realmente marcadas",
    ).toBeVisible();

    const bar = page.locator("[data-lote-selecionados]");
    await expect(bar).toBeVisible();
    expect(await bar.getAttribute("data-lote-selecionados")).toBe(String(howManyTagged));
    await expect(bar.getByText(new RegExp(`${howManyTagged} selecionados`))).toBeVisible();
    await capture(page, "05-contagem-e-barra");

    const transbordo = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(transbordo, "a página não rola na horizontal com a barra aberta").toBeLessThanOrEqual(0);
  });

  test("move several at once: the cards go to the new step, at the top and in the same order", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    expect(await orderInDatabase(stageDestinationId), "fixture: o destino começa com um card").toEqual([
      TITULO_ANCORADO,
    ]);

    await boxOfCard(page, TITULO(3)).click();
    await page.getByText(TITULO(5), { exact: true }).click({ modifiers: ["Shift"] });
    expect(await tagged(page)).toEqual([TITULO(3), TITULO(4), TITULO(5)]);

    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/leads/bulk") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: /mover para/i }).click();
    await page.getByRole("menuitem", { name: "Destino", exact: true }).click();
    const r = await response;
    expect(r.status(), "manager pode mover em lote").toBe(200);

    await page.reload();
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    const inDatabase = await orderInDatabase(stageDestinationId);
    expect(inDatabase, "os três entraram no TOPO do destino, na ordem em que estavam").toEqual([
      TITULO(3),
      TITULO(4),
      TITULO(5),
      TITULO_ANCORADO,
    ]);

    expect(await orderInStage(page, stageDestinationId)).toEqual([
      TITULO(3),
      TITULO(4),
      TITULO(5),
      TITULO_ANCORADO,
    ]);
    expect(await orderInStage(page, stageOrigemId)).toEqual([
      TITULO(1),
      TITULO(2),
      TITULO(6),
      TITULO(7),
      TITULO(8),
      TITULO(9),
    ]);

    const { data: date } = await admin
      .from("crm_leads")
      .select("position_in_stage")
      .eq("stage_id", stageDestinationId);
    const positions = ((date ?? []) as { position_in_stage: number }[]).map(
      (l) => l.position_in_stage,
    );
    expect(new Set(positions).size, "nenhum card empatou de posição no destino").toBe(
      positions.length,
    );

    await expect(page.locator("[data-lote-selecionados]")).toHaveCount(0);
    await capture(page, "06-depois-de-mover");
  });

  test("whoever cannot reassign does not see the control: agent does not receive 'Responsible…'", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

    await boxOfCard(page, TITULO(1)).click();
    const bar = page.locator("[data-lote-selecionados]");
    await expect(bar).toBeVisible();

    await expect(
      bar.getByRole("button", { name: /respons[áa]vel/i }),
      "atribuir em lote é ≥manager, e o botão não pode aparecer para agent",
    ).toHaveCount(0);
    await expect(bar.getByRole("button", { name: /mover para/i })).toBeVisible();
    await capture(page, "07-agent-sem-responsavel");

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });
    await boxOfCard(page, TITULO(1)).click();
    await expect(
      page.locator("[data-lote-selecionados]").getByRole("button", { name: /respons[áa]vel/i }),
      "controle positivo: para manager o botão existe",
    ).toBeVisible();
  });

  test.describe("the frame fits the screen", () => {
    test.use({ viewport: { width: 820, height: 600 } });

    test("the sidebar is at the bottom of the screen and the stage name does not disappear when scrolling", async ({ page }) => {
      await login(page, creds.users.manager!.email, creds.password);
      await page.goto(`/app/pipelines/${pipelineId}`);
      await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

      const board = page.locator("[data-quadro-do-funil]");
      const measurement = await board.evaluate((el) => ({
        pe: el.getBoundingClientRect().bottom,
        janela: window.innerHeight,
        rolaDeLado: el.scrollWidth > el.clientWidth,
        rolaParaBaixo: el.scrollHeight > el.clientHeight,
        paginaRola: document.documentElement.scrollHeight - document.documentElement.clientHeight,
      }));
      expect(measurement.rolaDeLado, "fixture: em 820px as duas etapas não cabem lado a lado").toBe(true);
      expect(measurement.rolaParaBaixo, "fixture: a etapa de origem passa da altura do quadro").toBe(true);
      expect(measurement.pe, "o pé do quadro — onde mora a barra lateral — está dentro da tela").toBeLessThanOrEqual(
        measurement.janela,
      );
      expect(measurement.paginaRola, "quem rola é o quadro, não a página").toBeLessThanOrEqual(2);

      await board.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      const header = column(page, stageOrigemId).locator("[data-cabecalho-da-etapa]");
      const nameOfStage = header.getByTestId("nome-etapa-quadro");
      await expect(nameOfStage).toHaveValue("Source");
      await expect(nameOfStage).toBeInViewport();
      const topOfHeader = (await header.boundingBox())!.y;
      const topOfBoard = (await board.boundingBox())!.y;
      expect(
        Math.abs(topOfHeader - topOfBoard),
        "rolado até o fim, o cabeçalho continua preso no alto do quadro",
      ).toBeLessThanOrEqual(2);
      await capture(page, "08-quadro-cabe-na-tela");
    });
  });

  test.describe("on touch, the card menu is reachable — and brings up Delete", () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test("the actions button is visible without hover and the menu offers Delete", async ({ page }) => {
      await login(page, creds.users.manager!.email, creds.password);
      await page.goto(`/app/pipelines/${pipelineId}`);
      await expect(page.getByText(TITULO(1), { exact: true })).toBeVisible({ timeout: 30_000 });

      const button = page.getByRole("button", { name: "Deal actions" }).first();
      await expect(button).toHaveCount(1);
      const opacity = await button.evaluate((el) => Number(getComputedStyle(el).opacity));
      expect(
        opacity,
        `o menu do card precisa ser visível sem hover no toque (opacidade computada ${opacity})`,
      ).toBe(1);

      fs.mkdirSync(EVIDENCE_TAP, { recursive: true });
      await page.screenshot({
        path: path.join(EVIDENCE_TAP, "01-botao-visivel-sem-hover.png"),
        fullPage: false,
      });

      await button.click();
      await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
      await page.screenshot({
        path: path.join(EVIDENCE_TAP, "02-menu-com-excluir.png"),
        fullPage: false,
      });
    });
  });
});
