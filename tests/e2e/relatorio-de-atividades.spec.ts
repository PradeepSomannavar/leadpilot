import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/relatorio-atividades");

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
const NAME_OF_PIPELINE = `Relatorio E2E ${SUFFIX}`;
const DEAL_RECENT = `Relatorio ${SUFFIX} recente`;
const DEAL_OLD = `Relatorio ${SUFFIX} antigo`;

const RECENTES = { pessoas: 3, agentes: 2, automatico: 1 };
const OLD = 4;

let pipelineId = "";
let stageId = "";
let leadRecentId = "";
let leadOldId = "";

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

async function totalInScreen(page: Page): Promise<number> {
  const text = await page.getByTestId("total-de-atividades").innerText();
  return Number(text.replace(/\D/g, ""));
}

async function series(page: Page): Promise<{ barras: number; soma: number }> {
  return page.evaluate(() => {
    const barras = [...document.querySelectorAll("[data-dia]")];
    return {
      barras: barras.length,
      soma: barras.reduce((s, b) => s + Number(b.getAttribute("data-quantidade") ?? 0), 0),
    };
  });
}

async function choosePeriod(page: Page, days: number, barrasExpected: number): Promise<void> {
  await page.getByRole("combobox", { name: "Period" }).click();
  await page.getByRole("option", { name: `Últimos ${days} dias` }).click();
  await expect
    .poll(async () => (await series(page)).barras, { timeout: 30_000 })
    .toBe(barrasExpected);
}

async function createLead(titulo: string): Promise<string> {
  const { data: date, error } = await admin
    .from("crm_leads")
    .insert({
      organization_id: creds.org_id,
      pipeline_id: pipelineId,
      stage_id: stageId,
      title: titulo,
      position_in_stage: 1000,
      source: "manual",
    })
    .select("id")
    .single();
  if (error) throw new Error(`lead ${titulo}: ${error.message}`);
  return (date as { id: string }).id;
}

interface ActivitySeed {
  leadId: string;
  tipo: string;
  actorKind: string;
  userId?: string | null;
  diasAtras: number;
  quantas: number;
}

async function seedActivities(a: ActivitySeed): Promise<void> {
  const rows = Array.from({ length: a.quantas }, (_, i) => ({
    organization_id: creds.org_id,
    lead_id: a.leadId,
    source_module: "e2e",
    type: a.tipo,
    actor_kind: a.actorKind,
    performed_by_user_id: a.userId ?? null,
    performed_at: new Date(
      Date.now() - a.diasAtras * 86_400_000 + i * 60_000,
    ).toISOString(),
    reason: `${SUFFIX} ${a.diasAtras}d #${i + 1}`,
    ...(a.actorKind === "ai" ? { evidence: { run_ids: [randomUUID()] } } : {}),
  }));
  const { error } = await admin.from("crm_lead_activities").insert(rows);
  if (error) throw new Error(`atividades (${a.tipo}): ${error.message}`);
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", "Relatorio E2E %");
  const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
  await admin.from("crm_leads").delete().in("pipeline_id", ids);
  await admin.from("crm_stages").delete().in("pipeline_id", ids);
  await admin.from("crm_pipelines").delete().in("id", ids);
}

test.describe("Activity report — the period, on the screen", () => {
  test.describe.configure({ timeout: 240_000 });
  test.use({ timezoneId: "America/Sao_Paulo" });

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
        slug: `relatorio-e2e-${SUFFIX}`,
      })
      .select("id")
      .single();
    if (errorPipeline) throw new Error(`funil: ${errorPipeline.message}`);
    pipelineId = (pipeline as { id: string }).id;

    const { data: stage, error: errorStage } = await admin
      .from("crm_stages")
      .insert({
        organization_id: creds.org_id,
        pipeline_id: pipelineId,
        name: "Stage",
        slug: `etapa-${SUFFIX}`,
        position: 1000,
      })
      .select("id")
      .single();
    if (errorStage) throw new Error(`etapa: ${errorStage.message}`);
    stageId = (stage as { id: string }).id;

    leadRecentId = await createLead(DEAL_RECENT);
    leadOldId = await createLead(DEAL_OLD);

    const manager = creds.users.manager!.id;
    await seedActivities({
      leadId: leadRecentId,
      tipo: "note",
      actorKind: "user",
      userId: manager,
      diasAtras: 1,
      quantas: RECENTES.pessoas,
    });
    await seedActivities({
      leadId: leadRecentId,
      tipo: "ai_turn",
      actorKind: "ai",
      diasAtras: 2,
      quantas: RECENTES.agentes,
    });
    await seedActivities({
      leadId: leadRecentId,
      tipo: "stage_changed",
      actorKind: "system",
      diasAtras: 3,
      quantas: RECENTES.automatico,
    });
    await seedActivities({
      leadId: leadOldId,
      tipo: "note",
      actorKind: "user",
      userId: manager,
      diasAtras: 20,
      quantas: OLD,
    });
  });

  test.afterAll(async () => {
    await cleanFixtures();
  });

  test("the door exists in the sidebar, in the Analysis group, and leads to the screen", async ({ page }) => {
    const errorsOfConsole: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errorsOfConsole.push(m.text());
    });

    await login(page, creds.users.manager!.email, creds.password);

    const sidebar = page.getByRole("navigation", { name: "Main navigation" });
    const item = sidebar.getByRole("link", { name: "Activities", exact: true });
    await expect(item, "tela sem porta é tela que só existe para quem digita a URL").toBeVisible({
      timeout: 30_000,
    });
    expect(await item.getAttribute("href")).toBe("/app/activities");

    const group = await item.evaluate((a) => {
      let el: Element | null = a;
      while (el && el.previousElementSibling === null) el = el.parentElement;
      const titles = [...document.querySelectorAll('nav[aria-label="Navegação principal"] h2')];
      const y = a.getBoundingClientRect().top;
      const above = titles.filter((h) => h.getBoundingClientRect().top < y);
      return (above[above.length - 1]?.textContent ?? "").trim();
    });
    expect(group, "Atividades pertence ao grupo Análise").toMatch(/an[áa]lise/i);

    await item.click();
    await page.waitForURL(/\/app\/activities/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { name: "Activities", level: 1 })).toBeVisible();
    await capture(page, "01-tela-de-atividades");

    const transbordo = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(transbordo, "a tela não rola na horizontal").toBeLessThanOrEqual(0);
    const inesperados = errorsOfConsole.filter(
      (e) => !/favicon|ResizeObserver|Download the React DevTools/i.test(e),
    );
    expect(inesperados, `erros de console: ${inesperados.join(" | ")}`).toEqual([]);
  });

  test("the three numbers add up to the total, and the daily series tells the same story", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/activities");
    await expect(page.getByTestId("total-de-atividades")).toBeVisible({ timeout: 30_000 });

    const total = await totalInScreen(page);
    expect(total, "as 6 atividades recentes da fixture têm de estar aí dentro").toBeGreaterThanOrEqual(
      RECENTES.pessoas + RECENTES.agentes + RECENTES.automatico,
    );

    const numberOfCard = async (shape: string): Promise<number> => {
      const text = await page.getByTestId(`origem-${shape}`).innerText();
      const m = text.match(/^\s*[^\d]*?(\d+)\s*$/m);
      return Number(m?.[1] ?? NaN);
    };
    const team = await numberOfCard("filled");
    const agents = await numberOfCard("ring");
    const automatic = await numberOfCard("dashed");
    expect(team + agents + automatic, "os três cartões precisam somar o total").toBe(total);
    expect(agents, "as 2 atividades de agente da fixture estão contadas").toBeGreaterThanOrEqual(
      RECENTES.agentes,
    );

    const s = await series(page);
    expect(s.barras, "7 dias desenham 8 barras (a janela é inclusiva nas pontas)").toBe(8);
    expect(s.soma, "a soma das barras é o total do período").toBe(total);

    await expect(page.getByTestId("ranking-de-atores").locator("> div")).not.toHaveCount(0);
    await expect(page.getByTestId("ranking-de-tipos").locator("> div")).not.toHaveCount(0);
    await expect(page.getByTestId("lista-de-atividades").locator("li")).not.toHaveCount(0);
    await capture(page, "02-numeros-e-serie");
  });

  test("changing the period changes the QUERY, not just the selector label", async ({ page }) => {
    const windowsRequests = new Set<string>();
    page.on("request", (r) => {
      const m = r.url().match(/\/api\/v1\/reports\/activities\?days=(\d+)/);
      if (m) windowsRequests.add(m[1]!);
    });

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/activities");
    await expect(page.getByTestId("total-de-atividades")).toBeVisible({ timeout: 30_000 });

    const totalIn7 = await totalInScreen(page);
    const seriesIn7 = await series(page);
    expect(seriesIn7.barras).toBe(8);

    await page.getByRole("combobox", { name: "Period" }).click();
    await expect(page.getByRole("option")).toHaveCount(3);
    await page.keyboard.press("Escape");

    await choosePeriod(page, 30, 31);
    const totalIn30 = await totalInScreen(page);
    const seriesIn30 = await series(page);

    expect(seriesIn30.barras, "30 dias desenham 31 barras").toBe(31);
    expect(seriesIn30.soma, "a série continua somando o total do período").toBe(totalIn30);
    expect(
      totalIn30 - totalIn7,
      "as atividades de 20 dias atrás só existem no período maior",
    ).toBeGreaterThanOrEqual(OLD);
    await capture(page, "03-periodo-30-dias");

    await choosePeriod(page, 90, 91);
    expect(await totalInScreen(page)).toBeGreaterThanOrEqual(totalIn30);

    await choosePeriod(page, 7, 8);
    expect(await totalInScreen(page)).toBe(totalIn7);

    expect(
      [...windowsRequests].sort(),
      "cada período escolhido virou uma consulta com a janela dele",
    ).toEqual(["30", "7", "90"]);
  });

  test("from the report line you get to the business — the list is not decorative", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/activities");
    await expect(page.getByTestId("total-de-atividades")).toBeVisible({ timeout: 30_000 });

    const list = page.getByTestId("lista-de-atividades");
    const shortcut = list.getByRole("link", { name: DEAL_RECENT }).first();
    await expect(shortcut, "cada linha aponta para o negócio de onde veio").toBeVisible();
    expect(await shortcut.getAttribute("href")).toBe(`/app/leads/${leadRecentId}`);

    await shortcut.click();
    await page.waitForURL(new RegExp(`/app/leads/${leadRecentId}`), { timeout: 30_000 });
    await expect(page.getByText(DEAL_RECENT).first()).toBeVisible({ timeout: 30_000 });
    await capture(page, "04-atalho-para-o-negocio");
  });

  test("the floor is a viewer: those who only read also see the organization's own report", async ({
    page,
  }) => {
    await login(page, creds.users.viewer!.email, creds.password);

    const sidebar = page.getByRole("navigation", { name: "Main navigation" });
    await expect(sidebar.getByRole("link", { name: "Activities", exact: true })).toBeVisible({
      timeout: 30_000,
    });

    await page.goto("/app/activities");
    await expect(page.getByRole("heading", { name: "Activities", level: 1 })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("total-de-atividades")).toBeVisible({ timeout: 30_000 });
    expect(await totalInScreen(page)).toBeGreaterThanOrEqual(
      RECENTES.pessoas + RECENTES.agentes + RECENTES.automatico,
    );
    await expect(page.getByText(/erro ao carregar/i)).toHaveCount(0);
    await capture(page, "05-viewer-le-o-relatorio");
  });
});
