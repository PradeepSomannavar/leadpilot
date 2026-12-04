import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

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

const NAME_MAIN = `Colunas E2E ${SUFFIX}`;
const HOWMANY = 14;
const CARDS_BY_STAGE = [HOWMANY, 0, 1, 0, 4, 0, 0, 0];
const TITULO = (stage: number, i: number) => `Col ${SUFFIX} e${stage} c${String(i).padStart(2, "0")}`;
let stages: { id: string; nome: string; cards: number }[] = [];

const NAME_SINGLE = `Colunas E2E ${SUFFIX} unica`;
let stageSingleId = "";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", `Colunas E2E ${SUFFIX}%`);
  const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
  await admin.from("crm_leads").delete().in("pipeline_id", ids);
  await admin.from("crm_stages").delete().in("pipeline_id", ids);
  await admin.from("crm_pipelines").delete().in("id", ids);
}

async function seedPipeline(name: string, cardsByStage: number[]): Promise<{ pipelineId: string; ids: string[] }> {
  const { data: pipeline, error } = await admin
    .from("crm_pipelines")
    .insert({ organization_id: creds.org_id, name: name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") })
    .select("id")
    .single();
  if (error) throw new Error(`funil ${name}: ${error.message}`);
  const pipelineId = (pipeline as { id: string }).id;

  const ids: string[] = [];
  const rows: Record<string, unknown>[] = [];
  for (let e = 0; e < cardsByStage.length; e++) {
    const { data: stage, error: errorStage } = await admin
      .from("crm_stages")
      .insert({
        organization_id: creds.org_id,
        pipeline_id: pipelineId,
        name: e === 0 ? "Comprida" : `Etapa ${e + 1}`,
        slug: `etapa-${e + 1}-${SUFFIX}`,
        position: (e + 1) * 1000,
      })
      .select("id")
      .single();
    if (errorStage) throw new Error(`etapa ${e + 1}: ${errorStage.message}`);
    const stageId = (stage as { id: string }).id;
    ids.push(stageId);
    for (let i = 0; i < cardsByStage[e]!; i++) {
      rows.push({
        organization_id: creds.org_id,
        pipeline_id: pipelineId,
        stage_id: stageId,
        title: TITULO(e, i + 1),
        position_in_stage: (i + 1) * 1000,
        source: "manual",
      });
    }
  }
  if (rows.length > 0) {
    const { error: errorLeads } = await admin.from("crm_leads").insert(rows);
    if (errorLeads) throw new Error(`leads de ${name}: ${errorLeads.message}`);
  }
  return { pipelineId, ids };
}

function board(page: Page): Locator {
  return page.locator("[data-quadro-do-funil]");
}

async function rolarUntilEnd(page: Page): Promise<void> {
  await board(page).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(400);
}

interface MeasurementOfColumn {
  id: string;
  altura: number;
  topo: number;
}

function measureColumns(page: Page): Promise<MeasurementOfColumn[]> {
  return page.$$eval("[data-etapa-do-quadro]", (els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute("data-etapa-do-quadro") ?? "",
        altura: r.height,
        topo: r.top,
      };
    }),
  );
}

function heightOfList(page: Page, stageId: string): Promise<number> {
  return page
    .locator(`[data-rfd-droppable-id="${stageId}"]`)
    .evaluate((el) => el.getBoundingClientRect().height);
}

async function openBoard(page: Page, pipelineId: string, firstTitulo: string): Promise<void> {
  await login(page, creds.users.manager!.email, creds.password);
  await page.goto(`/app/pipelines/${pipelineId}`);
  await expect(page.getByText(firstTitulo, { exact: true })).toBeVisible({ timeout: 30_000 });
}

test.describe("Funnel frame — empty column scrolls and header stuck with top", () => {
  test.describe.configure({ timeout: 240_000 });

  let pipelineMain = "";
  let pipelineSingle = "";

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await cleanFixtures();

    const main = await seedPipeline(NAME_MAIN, CARDS_BY_STAGE);
    pipelineMain = main.pipelineId;
    stages = main.ids.map((id, i) => ({
      id,
      nome: i === 0 ? "Comprida" : `Etapa ${i + 1}`,
      cards: CARDS_BY_STAGE[i]!,
    }));

    const single = await seedPipeline(NAME_SINGLE, [HOWMANY]);
    pipelineSingle = single.pipelineId;
    stageSingleId = single.ids[0]!;
  });

  test.afterAll(async () => {
    await cleanFixtures();
  });

  test("After scrolling to the end, ALL columns are the height of the longest one", async ({
    page,
  }) => {
    await openBoard(page, pipelineMain, TITULO(0, 1));

    const visible = await board(page).evaluate((el) => el.clientHeight);
    const scrollTotal = await board(page).evaluate((el) => el.scrollHeight);

    const before = await measureColumns(page);
    expect(before.length, "as 8 etapas do funil principal").toBe(8);

    await rolarUntilEnd(page);
    const scrollTop = await board(page).evaluate((el) => el.scrollTop);
    expect(scrollTop, "o quadro realmente rolou (há conteúdo abaixo da dobra)").toBeGreaterThan(0);

    const after = await measureColumns(page);
    const long = after.find((c) => c.id === stages[0]!.id)!;
    const cardsById = new Map(stages.map((e) => [e.id, e.cards]));
    const empty = after.filter((c) => cardsById.get(c.id) === 0);
    expect(empty.length, "há colunas VAZIAS no funil de prova").toBeGreaterThan(0);

    expect(long.altura, "a etapa comprida cresce além da tela").toBeGreaterThan(visible + 100);

    for (const v of empty) {
      expect(
        v.altura,
        `coluna vazia (${v.id}) parou na altura visível em vez de acompanhar a comprida`,
      ).toBeGreaterThan(visible + 100);
    }

    const alturas = after.map((c) => c.altura);
    const maior = Math.max(...alturas);
    const smaller = Math.min(...alturas);
    expect(
      maior - smaller,
      `alturas das colunas divergem: ${JSON.stringify(after.map((c) => [c.id, Math.round(c.altura)]))}`,
    ).toBeLessThanOrEqual(1);

    const listEmpty = await heightOfList(page, empty[0]!.id);
    const listLong = await heightOfList(page, stages[0]!.id);
    expect(
      Math.abs(listEmpty - listLong),
      `área de soltar da vazia (${Math.round(listEmpty)}px) difere da comprida (${Math.round(listLong)}px)`,
    ).toBeLessThanOrEqual(1);

    expect(scrollTotal).toBeGreaterThan(visible);
  });

  test("the stuck header of the step stays at the top WITH the top outline after scrolling", async ({
    page,
  }) => {
    await openBoard(page, pipelineMain, TITULO(0, 1));
    await rolarUntilEnd(page);

    const boxOfBoard = await board(page).boundingBox();
    expect(boxOfBoard).not.toBeNull();

    for (const stage of stages) {
      const header = page.locator(
        `[data-etapa-do-quadro="${stage.id}"] [data-cabecalho-da-etapa]`,
      );
      const box = await header.boundingBox();
      expect(box, `cabeçalho da etapa ${stage.nome} visível`).not.toBeNull();

      expect(
        box!.y,
        `cabeçalho da etapa ${stage.nome} solto no meio da rolagem (y=${box!.y}, quadro=${boxOfBoard!.y})`,
      ).toBeGreaterThanOrEqual(boxOfBoard!.y - 2);
      expect(box!.y).toBeLessThanOrEqual(boxOfBoard!.y + 4);

      const border = await header.evaluate((el) => {
        const s = getComputedStyle(el);
        return { largura: s.borderTopWidth, estilo: s.borderTopStyle, cor: s.borderTopColor };
      });
      expect(
        parseFloat(border.largura),
        `cabeçalho de ${stage.nome} sem espessura de borda em cima (${border.largura})`,
      ).toBeGreaterThanOrEqual(1);
      expect(border.estilo, `borda de cima de ${stage.nome} não é sólida`).toBe("solid");
      expect(
        border.cor,
        `borda de cima de ${stage.nome} transparente (${border.cor})`,
      ).not.toMatch(/rgba?\([^)]*,\s*0\s*\)$/);

      expect(box!.y + box!.height).toBeLessThanOrEqual(boxOfBoard!.y + boxOfBoard!.height + 2);
    }
  });

  test("CONTROL: table with ONE step only remains correct (the column occupies the visible height)", async ({
    page,
  }) => {
    await openBoard(page, pipelineSingle, TITULO(0, 1));

    const columns = await measureColumns(page);
    expect(columns.length, "o funil de uma etapa desenha uma coluna").toBe(1);

    const visible = await board(page).evaluate((el) => el.clientHeight);
    expect(columns[0]!.altura).toBeGreaterThan(visible);

    await rolarUntilEnd(page);
    const header = page.locator(
      `[data-etapa-do-quadro="${stageSingleId}"] [data-cabecalho-da-etapa]`,
    );
    const border = await header.evaluate((el) => getComputedStyle(el).borderTopWidth);
    expect(parseFloat(border)).toBeGreaterThanOrEqual(1);
  });

  test("CONTROL: columns of DIFFERENT heights (0, 1 and 4 cards) are all the same as the longest", async ({
    page,
  }) => {
    await openBoard(page, pipelineMain, TITULO(0, 1));
    await rolarUntilEnd(page);

    const after = await measureColumns(page);
    const byId = new Map(after.map((c) => [c.id, c.altura]));

    const short = stages.filter((e) => e.cards < HOWMANY);
    expect(short.length).toBe(7);
    const long = byId.get(stages[0]!.id)!;
    for (const e of short) {
      expect(
        Math.abs(byId.get(e.id)! - long),
        `etapa ${e.nome} (${e.cards} cards) com ${Math.round(byId.get(e.id)!)}px, comprida com ${Math.round(long)}px`,
      ).toBeLessThanOrEqual(1);
    }
  });

  test("CONTROL: dragging remains intact — @hello-pangea/dnd auto-scrolling remains alive", async ({
    page,
  }) => {
    await openBoard(page, pipelineMain, TITULO(0, 1));

    const card = page
      .locator("[data-rfd-draggable-id]")
      .filter({ has: page.getByText(TITULO(0, 1), { exact: true }) });
    const boxCard = await card.boundingBox();
    const boxBoard = await board(page).boundingBox();
    expect(boxCard).not.toBeNull();
    expect(boxBoard).not.toBeNull();

    const x = boxCard!.x + 6;
    const y = boxCard!.y + 4;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 12, { steps: 5 });
    await page.waitForTimeout(150);
    const targetY = boxBoard!.y + boxBoard!.height - 6;
    await page.mouse.move(x, targetY, { steps: 25 });
    await page.waitForTimeout(1200);

    const arrastando = await page.$$eval("[data-rfd-draggable-id]", (els) =>
      els.filter((el) => getComputedStyle(el).position === "fixed").length,
    );
    expect(arrastando, "o arraste nem começou — o gesto não pegou o card").toBe(1);
    const rolouAlone = await board(page).evaluate((el) => el.scrollTop);
    await page.mouse.up();
    await page.waitForTimeout(300);

    expect(
      rolouAlone,
      "o quadro não rolou sozinho durante o arraste — a rolagem automática do dnd morreu",
    ).toBeGreaterThan(0);
  });
});
