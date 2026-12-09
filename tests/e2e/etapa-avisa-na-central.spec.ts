import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";
import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const SECRET_OF_DRENO = process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo";

const EVIDENCE = path.join(process.cwd(), "evidence", "stage-notifies-notification-center");
fs.mkdirSync(EVIDENCE, { recursive: true });

const WAIT = 60_000;
const PASSWORD = `Local-${randomUUID()}!`;
const SUFFIX = randomUUID().slice(0, 8);
const CUSTOMER = `Maria Souza ${SUFFIX}`;

let userId = "";
let email = "";
let orgId = "";
let pipelineIdLocal = "";
let stageNew = "";
let stageConfirmed = "";
let stageSent = "";
let dealId = "";

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return (date as { id: string }).id;
}

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: WAIT });
}

async function drenar(page: Page): Promise<void> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${SECRET_OF_DRENO}` },
  });
  expect(r.status(), "o dreno tem que responder 200").toBe(200);
  const summary = ((await r.json()) as { data: { failed: number; dead: number } }).data;
  expect(summary.failed + summary.dead, "nenhum handler pode ter falhado no dreno").toBe(0);
}

async function move(page: Page, stage: string): Promise<void> {
  const { data: date, error } = await db.from("crm_leads").select("updated_at").eq("id", dealId).single();
  if (error) throw error;
  const r = await page.request.post(`/api/v1/leads/${dealId}/move`, {
    data: { stage_id: stage, position_in_stage: 1, expected_updated_at: (date as { updated_at: string }).updated_at },
  });
  expect(r.status(), await r.text()).toBe(200);
}

test.beforeAll(async () => {
  email = `etapa-avisa-${SUFFIX}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !date.user) throw error ?? new Error("usuário não nasceu");
  userId = date.user.id;

  orgId = await insert("organizations", {
    slug: `etapa-avisa-${SUFFIX}`,
    legal_name: `Loja ${SUFFIX}`,
    display_name: `Loja ${SUFFIX}`,
    onboarded_at: new Date().toISOString(),
  });
  const { error: errorOfBond } = await db.from("user_organizations").insert({
    organization_id: orgId,
    user_id: userId,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  if (errorOfBond) throw errorOfBond;

  pipelineIdLocal = await insert("crm_pipelines", { organization_id: orgId, name: `Pedidos ${SUFFIX}`, slug: `pedidos-${SUFFIX}` });
  stageNew = await insert("crm_stages", { organization_id: orgId, pipeline_id: pipelineIdLocal, name: "New", slug: "novo", position: 1 });
  stageConfirmed = await insert("crm_stages", {
    organization_id: orgId, pipeline_id: pipelineIdLocal, name: "Pedido confirmado", slug: "pedido-confirmado", position: 2,
  });
  stageSent = await insert("crm_stages", { organization_id: orgId, pipeline_id: pipelineIdLocal, name: "Sent", slug: "enviado", position: 3 });
  const contact = await insert("contacts", {
    organization_id: orgId, display_name: CUSTOMER, phone_number: `+55119${String(Date.now()).slice(-8)}`,
  });
  dealId = await insert("crm_leads", {
    organization_id: orgId, pipeline_id: pipelineIdLocal, stage_id: stageNew, contact_id: contact, title: CUSTOMER,
  });
});

test.afterAll(async () => {
  if (orgId) await db.from("organizations").delete().eq("id", orgId);
  if (userId) await db.auth.admin.deleteUser(userId);
});

async function openPipeline(page: Page, pipelineId: string): Promise<void> {
  const header = page.getByTestId(`abrir-funil-${pipelineId}`);
  if ((await header.getAttribute("aria-expanded")) === "false") {
    await header.click();
    await expect(header).toHaveAttribute("aria-expanded", "true");
  }
}

test("the marked stage notifies the team at Central; the neighbor, without the brand, no", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  await page.goto("/app/settings/tenant/pipelines");
  await openPipeline(page, pipelineIdLocal);
  const key = page.getByTestId(`avisar-${stageConfirmed}`);
  await expect(key).toBeVisible({ timeout: WAIT });
  await expect(key, "vem desligada").toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId(`avisar-${stageSent}`)).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId(`etapa-${stageConfirmed}`)).toContainText(
    "Notify the team in the Notification center when a deal enters here",
  );
  await key.click();
  await expect(key).toHaveAttribute("aria-checked", "true", { timeout: WAIT });
  await page.screenshot({ path: path.join(EVIDENCE, "01-chave-ligada-na-etapa.png"), fullPage: true });

  await page.reload();
  await expect(page.getByTestId(`avisar-${stageConfirmed}`)).toHaveAttribute("aria-checked", "true", { timeout: WAIT });
  await expect(page.getByTestId(`avisar-${stageSent}`)).toHaveAttribute("aria-checked", "false");

  await move(page, stageConfirmed);
  await drenar(page);

  await page.goto("/app/ai/inbox");
  const notice = page.getByTestId("inbox-item").filter({ hasText: "Negócio entrou em «Pedido confirmado»" });
  await expect(notice).toHaveCount(1, { timeout: WAIT });
  await expect(notice).toContainText("Abra o negócio para dar o próximo passo.");
  await expect(notice).not.toContainText(CUSTOMER);
  await page.screenshot({ path: path.join(EVIDENCE, "02-aviso-na-central.png"), fullPage: true });

  await move(page, stageSent);
  await drenar(page);
  await page.reload();
  await expect(page.getByTestId("inbox-item").filter({ hasText: "Deal entered" })).toHaveCount(1);
  await expect(page.getByTestId("inbox-item").filter({ hasText: "«Enviado»" })).toHaveCount(0);

  await notice.getByRole("link", { name: "Open deal" }).click();
  await expect(page).toHaveURL(new RegExp(`/app/pipelines/${pipelineIdLocal}\\?lead=${dealId}`), { timeout: WAIT });
  await expect(page.getByRole("dialog").getByText(CUSTOMER, { exact: true }).first()).toBeVisible({ timeout: WAIT });
  await page.screenshot({ path: path.join(EVIDENCE, "03-abrir-negocio.png"), fullPage: true });
});
