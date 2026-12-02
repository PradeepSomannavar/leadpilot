import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA_PERDA ?? path.join(process.cwd(), "evidence/motivos-de-perda-do-funil");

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
const NAME_OF_PIPELINE = `Perda E2E ${SUFFIX}`;
const TITULO = `Perda ${SUFFIX} card`;
const REASONS = ["No budget", "Fora do perfil"];

let pipelineId = "";
let stageOpenId = "";
let leadId = "";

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

async function valuesOffered(page: Page): Promise<string[]> {
  return page.locator('input[name="lost-reason"]').evaluateAll((els) =>
    els.map((el) => (el as HTMLInputElement).value),
  );
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", "Perda E2E %");
  const ids = ((date ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return;
  await admin.from("crm_lead_activities").delete().in("pipeline_id", ids);
  await admin.from("crm_leads").delete().in("pipeline_id", ids);
  await admin.from("crm_stages").delete().in("pipeline_id", ids);
  await admin.from("crm_pipelines").delete().in("id", ids);
}

test.describe("Missing window — the reasons are those of the funnel", () => {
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
        slug: `perda-e2e-${SUFFIX}`,
        settings: { lost_reasons: REASONS },
      })
      .select("id")
      .single();
    if (errorPipeline) throw new Error(`funil: ${errorPipeline.message}`);
    pipelineId = (pipeline as { id: string }).id;

    for (const [name, position, loss] of [
      ["Open", 1000, false],
      ["Lost", 2000, true],
    ] as [string, number, boolean][]) {
      const { data: date, error } = await admin
        .from("crm_stages")
        .insert({
          organization_id: creds.org_id,
          pipeline_id: pipelineId,
          name: name,
          slug: `${name.toLowerCase()}-${SUFFIX}`,
          position: position,
          is_lost: loss,
        })
        .select("id")
        .single();
      if (error) throw new Error(`etapa ${name}: ${error.message}`);
      if (name === "Open") stageOpenId = (date as { id: string }).id;
    }

    const { data: lead, error: errorLead } = await admin
      .from("crm_leads")
      .insert({
        organization_id: creds.org_id,
        pipeline_id: pipelineId,
        stage_id: stageOpenId,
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
    await cleanFixtures();
  });

  test("the window offers the reasons for the funnel, refuses what the bank would deny and records the chosen one", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/pipelines/${pipelineId}`);
    await expect(page.getByText(TITULO, { exact: true })).toBeVisible({ timeout: 30_000 });

    await page.getByRole("button", { name: "Deal actions" }).first().click();
    await page.getByRole("menuitem", { name: "Mark as lost" }).click();
    await expect(page.getByText("Mark as lost").last()).toBeVisible();

    expect(
      await valuesOffered(page),
      "a janela tem de oferecer os motivos DESTE funil, mais o escape 'Outro'",
    ).toEqual([...REASONS, "other"]);
    await expect(page.getByText("Payment failed")).toHaveCount(0);
    await capture(page, "01-motivos-do-funil");

    await page.locator('input[name="lost-reason"][value="other"]').check();
    await expect(
      page.getByText(/cadastre em CRM › Ver tudo em CRM › Etapas do funil/),
      "sem esta frase, 'Outro' é beco sem saída: recusa todo texto novo e não diz onde se cadastra um",
    ).toBeVisible();

    const confirm = page.getByRole("button", { name: "Confirm" });
    await expect(confirm, "'Outro' sem detalhe é o escape que o servidor aceita").toBeEnabled();

    await page.getByLabel(/Detalhe \(opcional\)/).fill("Cliente mudou de ideia");
    await expect(page.getByRole("alert")).toHaveText(
      "That loss reason isn't on this pipeline's list — choose one of the configured reasons.",
    );
    await expect(confirm, "texto fora da lista é o que o trigger recusa").toBeDisabled();
    await capture(page, "02-outro-recusado");

    await page.locator(`input[name="lost-reason"][value="${REASONS[1]}"]`).check();
    const response = page.waitForResponse(
      (r) => r.url().includes(`/leads/${leadId}/lose`) && r.request().method() === "POST",
    );
    await confirm.click();
    const r = await response;
    expect(r.status(), "o trigger aceita o valor que a tela ofereceu").toBe(200);

    const { data: date } = await admin
      .from("crm_leads")
      .select("lost_reason, status")
      .eq("id", leadId)
      .single();
    expect(date).toMatchObject({ lost_reason: REASONS[1], status: "lost" });
    await capture(page, "03-perdido-com-o-motivo-do-funil");
  });
});
