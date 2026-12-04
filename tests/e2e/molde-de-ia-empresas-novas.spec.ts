import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";
import { expect, test } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const { url, serviceRole } = credenciaisSupabaseDeTeste();
const db = createClient(url, serviceRole, { auth: { autoRefreshToken: false, persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "molde-ia-empresas-nuevas");
const SUFFIX = Date.now().toString(36);
const PASSWORD = `Senha-e2e-${SUFFIX}!`;
const EMAIL = `dono-molde-${SUFFIX}@exemplo.test`;
const NAME_OF_MOLD = `Molde E2E ${SUFFIX}`;
const NAME_OF_NEW = `Nova do Molde ${SUFFIX}`;

let ownerId = "";
let moldId = "";
let newId = "";

async function photo(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const { data: u, error: ue } = await db.auth.admin.createUser({
    email: EMAIL,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: "Dono do molde" },
  });
  if (ue || !u.user) throw new Error(`createUser: ${ue?.message}`);
  ownerId = u.user.id;

  const { data: org, error: oe } = await db
    .from("organizations")
    .insert({
      slug: `e2e-molde-${SUFFIX}`,
      legal_name: `${NAME_OF_MOLD} LTDA`,
      display_name: NAME_OF_MOLD,
      onboarded_at: new Date().toISOString(),
      settings: { llm: { provider: "openai", default_model: "gpt-5-mini" } },
    })
    .select("id")
    .single();
  if (oe || !org) throw new Error(`organizations: ${oe?.message}`);
  moldId = org.id as string;

  const bond = await db
    .from("user_organizations")
    .insert({ user_id: ownerId, organization_id: moldId, role: "admin", accepted_at: new Date().toISOString() });
  if (bond.error) throw new Error(`user_organizations: ${bond.error.message}`);

  const pa = await db
    .from("platform_admins")
    .insert({ user_id: ownerId, granted_by: ownerId, scope: "full", mfa_required: false, reason: "fixture e2e do molde de IA" });
  if (pa.error) throw new Error(`platform_admins: ${pa.error.message}`);

  const functions = await db.from("ai_purpose_bindings").insert([
    { organization_id: moldId, purpose: "stage_classifier", provider: "anthropic", model_id: "claude-haiku-4-5" },
    { organization_id: moldId, purpose: "compaction", provider: "openai", model_id: "gpt-5-mini" },
    {
      organization_id: moldId,
      purpose: "checkpoint",
      provider: "openai",
      model_id: "gpt-do-gateway",
      base_url: "https://gw.exemplo.test/v1",
    },
  ]);
  if (functions.error) throw new Error(`ai_purpose_bindings: ${functions.error.message}`);

  await db.from("platform_settings").upsert({ id: 1, molde_de_ia_org_id: null }, { onConflict: "id" });
});

test.afterAll(async () => {
  await db.from("platform_settings").update({ molde_de_ia_org_id: null }).eq("id", 1);
  for (const id of [newId, moldId]) if (id) await db.from("organizations").delete().eq("id", id);
  if (ownerId) {
    await db.from("platform_admins").delete().eq("user_id", ownerId);
    await db.auth.admin.deleteUser(ownerId).catch(() => undefined);
  }
});

test("choose the template, create the company and see the AI copied — on the screen", async ({ page }) => {
  test.setTimeout(240_000);

  await page.goto("/login");
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 60_000 });

  await page.goto("/admin/sistema");
  const card = page.getByTestId("molde-de-ia");
  await expect(card.getByText("AI for new companies", { exact: true })).toBeVisible();
  await expect(page.getByTestId("resumo-do-molde")).toContainText(
    "Cada empresa nova começa com o modelo padrão do produto",
  );
  await card.scrollIntoViewIfNeeded();
  await photo(page, "01-sem-molde");

  await page.getByRole("combobox", { name: "AI for new companies" }).click();
  await page.getByRole("option", { name: NAME_OF_MOLD, exact: true }).click();
  const summary = page.getByTestId("resumo-do-molde");
  await expect(summary).toContainText("A próxima empresa vai nascer com 2 funções de IA configuradas:");
  await expect(page.getByTestId("modelos-do-molde")).toContainText("claude-haiku-4-5");
  await expect(page.getByTestId("modelos-do-molde")).toContainText("gpt-5-mini");
  await expect(page.getByTestId("modelos-do-molde")).not.toContainText("gpt-do-gateway");
  await expect(page.getByTestId("padrao-do-molde")).toContainText("gpt-5-mini");
  await expect(page.getByTestId("deixadas-do-molde")).toContainText("1 função desta empresa fica de fora");
  await photo(page, "02-molde-escolhido");

  await expect
    .poll(async () => (await db.from("platform_settings").select("molde_de_ia_org_id").eq("id", 1).single()).data)
    .toEqual({ molde_de_ia_org_id: moldId });

  await page.reload();
  await expect(page.getByRole("combobox", { name: "AI for new companies" })).toContainText(NAME_OF_MOLD);

  await page.goto("/admin/tenants/new");
  await expect(page.getByTestId("aviso-molde-de-ia")).toContainText(NAME_OF_MOLD);
  await page.getByLabel("Display name").fill(NAME_OF_NEW);
  await page.getByLabel("Responsible party’s email").fill(EMAIL);
  const response = page.waitForResponse(
    (r) => r.url().endsWith("/api/v1/admin/tenants") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create organization", exact: true }).click();
  const created = await response;
  expect(created.status()).toBe(201);
  newId = ((await created.json()) as { data: { id: string } }).data.id;
  await expect(page.getByText("Organization created", { exact: true })).toBeVisible();
  await photo(page, "03-empresa-criada");

  await page.getByRole("link", { name: "View organization" }).click();
  await page.waitForURL(`**/admin/tenants/${newId}`, { timeout: 30_000 });
  const ia = page.getByTestId("ia-do-molde");
  await expect(ia).toContainText(`Esta empresa nasceu com a IA de ${NAME_OF_MOLD}.`);
  await expect(ia).toContainText("2 funções de IA copiadas");
  await expect(ia).toContainText("gpt-5-mini");
  await photo(page, "04-pagina-da-empresa");

  const ready = await db.from("organizations").update({ onboarded_at: new Date().toISOString() }).eq("id", newId);
  if (ready.error) throw new Error(`onboarded_at: ${ready.error.message}`);
  await page.goto("/app");
  await page.getByTestId("tenant-switcher").click();
  await page.getByTestId(`tenant-switcher-item-${newId}`).click();
  const selector = page.getByTestId("tenant-switcher");
  await expect(selector, "a troca para a empresa nova não terminou").toBeEnabled({ timeout: 60_000 });
  await expect(selector, "a troca para a empresa nova não pegou").toContainText(NAME_OF_NEW, { timeout: 20_000 });

  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]', { timeout: 30_000 });

  await page.getByTestId("avancado-entender").click();
  await expect(page.getByTestId("ponto-stage_classifier")).toContainText("claude-haiku-4-5");

  await page.getByTestId("avancado-lembrar").click();
  await expect(page.getByTestId("ponto-compaction")).toContainText("gpt-5-mini");
  await expect(page.getByTestId("ponto-checkpoint")).not.toContainText("gpt-do-gateway");
  await expect(page.getByTestId("ponto-checkpoint")).toContainText("gpt-5-mini");
  await page.getByTestId("ponto-compaction").scrollIntoViewIfNeeded();
  await photo(page, "05-provedores-da-empresa-nova");

  const { data: copied } = await db
    .from("ai_purpose_bindings")
    .select("purpose, provider, model_id, credential_id, base_url")
    .eq("organization_id", newId)
    .order("purpose");
  expect(copied).toEqual([
    { purpose: "compaction", provider: "openai", model_id: "gpt-5-mini", credential_id: null, base_url: null },
    {
      purpose: "stage_classifier",
      provider: "anthropic",
      model_id: "claude-haiku-4-5",
      credential_id: null,
      base_url: null,
    },
  ]);
});
