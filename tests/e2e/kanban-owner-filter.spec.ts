import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string; id?: string }>;
  kanban?: { pipeline_id: string };
}

function loadCreds(): Creds {
  const needsBase = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needsBase()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.kanban?.pipeline_id) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-kanban.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

const creds = loadCreds();

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

test("filter by person responsible reflects the URL and hides leads with owner", async ({ page }) => {
  await login(page, creds.users.manager!.email);
  await page.goto(`/app/pipelines/${creds.kanban!.pipeline_id}`);

  const owned = page.getByRole("heading", { name: "Pedido E2E com responsavel" });
  const unowned = page.getByRole("heading", { name: "Pedido E2E sem responsavel" });
  await expect(owned).toBeVisible();
  await expect(unowned).toBeVisible();
  await expect(page.getByText("No owner").first()).toBeVisible();

  await page.getByRole("button", { name: /^Responsável:/ }).click();
  await page.getByRole("menuitem", { name: "No owner" }).click();

  await expect(page).toHaveURL(/owner=unassigned/);
  await expect(unowned).toBeVisible();
  await expect(owned).toHaveCount(0);
});

test.describe("dragging the same card twice in a row (#916)", () => {
  test.describe.configure({ timeout: 240_000 });

  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const SUFFIX = `${Date.now()}`.slice(-7);
  const TITULO = `Arrasto ${SUFFIX} duas vezes`;
  const EVIDENCE = path.join(process.cwd(), "evidence", "arrastar-duas-vezes");
  let pipelineId = "";
  let leadId = "";
  const stages: string[] = [];

  async function clean(): Promise<void> {
    const { data: date } = await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", creds.org_id)
      .like("name", "Arrasto E2E %");
    const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
    if (ids.length === 0) return;
    await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
    await admin.from("crm_leads").delete().in("pipeline_id", ids);
    await admin.from("crm_stages").delete().in("pipeline_id", ids);
    await admin.from("crm_pipelines").delete().in("id", ids);
  }

  test.beforeAll(async () => {
    await clean();
    const { data: pipeline, error } = await admin
      .from("crm_pipelines")
      .insert({
        organization_id: creds.org_id,
        name: `Arrasto E2E ${SUFFIX}`,
        slug: `arrasto-e2e-${SUFFIX}`,
      })
      .select("id")
      .single();
    if (error) throw new Error(`funil: ${error.message}`);
    pipelineId = (pipeline as { id: string }).id;
    for (const [name, position] of [
      ["Income", 1000],
      ["Conversation", 2000],
      ["Proposal", 3000],
    ] as [string, number][]) {
      const { data: date, error: errorStage } = await admin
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
      if (errorStage) throw new Error(`etapa ${name}: ${errorStage.message}`);
      stages.push((date as { id: string }).id);
    }
    const { data: lead, error: errorLead } = await admin
      .from("crm_leads")
      .insert({
        organization_id: creds.org_id,
        pipeline_id: pipelineId,
        stage_id: stages[0],
        title: TITULO,
        position_in_stage: 1000,
        source: "manual",
      })
      .select("id")
      .single();
    if (errorLead) throw new Error(`lead: ${errorLead.message}`);
    leadId = (lead as { id: string }).id;
  });

  test.afterAll(async () => {
    await clean();
  });

  function listOfStage(page: Page, stageId: string): Locator {
    return page.locator(`[data-rfd-droppable-id="${stageId}"]`);
  }

  async function dragToRight(page: Page, card: Locator): Promise<number> {
    const response = page.waitForResponse(
      (r) => r.url().includes(`/api/v1/leads/${leadId}/move`) && r.request().method() === "POST",
      { timeout: 60_000 },
    );
    await card.focus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(400);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(400);
    await page.keyboard.press("Space");
    return (await response).status();
  }

  test("the second drag, right after the first, does not fall under 'modified by another user'", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);
    await page.goto(`/app/pipelines/${pipelineId}`);
    const card = page.getByRole("group", { name: `Negócio: ${TITULO}` });
    await expect(card).toBeVisible({ timeout: 60_000 });

    await page.route(`**/api/v1/pipelines/${pipelineId}/board**`, async (route) => {
      await new Promise((resolves) => setTimeout(resolves, 15_000));
      await route.continue().catch(() => undefined);
    });

    expect(await dragToRight(page, card), "primeiro arrasto").toBe(200);
    await expect(listOfStage(page, stages[1]!).getByRole("group", { name: `Negócio: ${TITULO}` })).toBeVisible();
    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "01-depois-do-primeiro.png"), fullPage: true });

    expect(await dragToRight(page, card), "segundo arrasto").toBe(200);
    await expect(listOfStage(page, stages[2]!).getByRole("group", { name: `Negócio: ${TITULO}` })).toBeVisible();
    await expect(page.getByText(/modificado por outro/i)).toHaveCount(0);
    await page.screenshot({ path: path.join(EVIDENCE, "02-depois-do-segundo.png"), fullPage: true });

    const { data: date } = await admin.from("crm_leads").select("stage_id").eq("id", leadId).single();
    expect((date as { stage_id: string }).stage_id, "o banco guardou a terceira etapa").toBe(stages[2]);
  });
});

test.describe("Attendant creates business in 'Only yours' mode (#2547)", () => {
  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const TITULO = `Novo negócio do Atendente ${`${Date.now()}`.slice(-7)}`;
  let modoOriginal: unknown = undefined;

  async function writeModo(modo: unknown): Promise<void> {
    const { data: date, error } = await admin.from("organizations").select("settings").eq("id", creds.org_id).single();
    if (error) throw new Error(`settings da org: ${error.message}`);
    const settings = { ...((date as { settings: Record<string, unknown> | null }).settings ?? {}) };
    if (modo === undefined) delete settings.visibility_mode;
    else settings.visibility_mode = modo;
    const { error: errorLocal } = await admin.from("organizations").update({ settings }).eq("id", creds.org_id);
    if (errorLocal) throw new Error(`gravar settings da org: ${errorLocal.message}`);
  }

  test.beforeAll(async () => {
    const { data: date } = await admin.from("organizations").select("settings").eq("id", creds.org_id).single();
    modoOriginal = (date as { settings: Record<string, unknown> | null } | null)?.settings?.visibility_mode;
    await writeModo("own");
  });

  test.afterAll(async () => {
    await admin.from("crm_leads").delete().eq("organization_id", creds.org_id).eq("title", TITULO);
    await writeModo(modoOriginal);
  });

  test("the 'New business' button creates it, and the business appears on the Attendant's board as his", async ({ page }) => {
    await login(page, creds.users.agent!.email);
    await page.goto(`/app/pipelines/${creds.kanban!.pipeline_id}`);

    await page.getByRole("button", { name: "New deal", exact: true }).click();
    await page.locator("#title").fill(TITULO);
    const response = page.waitForResponse(
      (r) => r.url().endsWith("/api/v1/leads") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Create deal" }).click();
    expect((await response).status(), "a criação não pode ser recusada").toBe(201);

    await expect(page.getByRole("heading", { name: TITULO })).toBeVisible({ timeout: 30_000 });
    fs.mkdirSync(path.join(process.cwd(), "evidence", "atendente-cria-no-so-os-seus"), { recursive: true });
    await page.screenshot({
      path: path.join(process.cwd(), "evidence", "atendente-cria-no-so-os-seus", "01-card-no-quadro.png"),
      fullPage: true,
    });

    const { data: date } = await admin
      .from("crm_leads")
      .select("owner_user_id, owner_kind, assigned_at")
      .eq("organization_id", creds.org_id)
      .eq("title", TITULO)
      .single();
    const lead = date as { owner_user_id: string | null; owner_kind: string | null; assigned_at: string | null };
    expect(lead.owner_user_id, "o responsável é o próprio Atendente").toBe(creds.users.agent!.id);
    expect(lead.owner_kind).toBe("user");
    expect(lead.assigned_at, "entra como atribuído, com a data").not.toBeNull();
  });
});
