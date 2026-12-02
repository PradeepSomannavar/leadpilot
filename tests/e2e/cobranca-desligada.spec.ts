import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });
const password = `Local-${randomUUID()}!`;
const suffix = randomUUID().slice(0, 8);
const EVIDENCE = "evidence/cobranca-planos-e-limites";
const KEY = "MODULO_COBRANCA";

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });
}

test("Without the key, nothing about the charge appears and what was there remains the same", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(20_000);
  mkdirSync(EVIDENCE, { recursive: true });
  let ownerId: string | null = null;
  let orgId: string | null = null;
  let failureOfScenario: unknown;

  try {
    const clears = await db.from("platform_config").delete().eq("chave", KEY);
    if (clears.error) throw clears.error;
    const rest = await db.from("platform_config").select("chave").eq("chave", KEY);
    if (rest.error) throw rest.error;
    expect(rest.data).toEqual([]);

    const email = `cob-desligada-${suffix}@invariant.test`;
    const created = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("não criou o dono");
    ownerId = created.data.user.id;
    const org = await db.from("organizations").insert({
      slug: `cob-desligada-${suffix}`, display_name: `Empresa única ${suffix}`, legal_name: "Empresa única",
      onboarded_at: new Date().toISOString(), settings: { plan: "pro" },
    }).select("id").single();
    if (org.error) throw org.error;
    orgId = org.data.id as string;
    const bond = await db.from("user_organizations").insert({
      organization_id: orgId, user_id: ownerId, role: "admin", accepted_at: new Date().toISOString(),
    });
    if (bond.error) throw bond.error;
    const pa = await db.from("platform_admins").insert({
      user_id: ownerId, granted_by: ownerId, scope: "full", mfa_required: false, reason: "E2E cobrança desligada",
    });
    if (pa.error) throw pa.error;

    await signIn(page, email);

    await page.goto("/admin/dashboard");
    await expect(page.getByRole("link", { name: "Tenants" }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "Billing" })).toHaveCount(0);
    expect((await page.goto("/admin/cobranca"))?.status()).toBe(404);

    await page.goto("/admin/tenants/new");
    await expect(page.getByRole("combobox", { name: "Plan" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Billing plan" })).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/desligada-novo-tenant.png`, fullPage: true });

    await page.goto(`/admin/tenants/${orgId}`);
    await expect(page.getByRole("heading", { name: "Billing" })).toHaveCount(0);

    await page.goto("/admin/sistema");
    await expect(page.getByRole("switch", { name: "External database" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Billing your customers" })).toHaveAttribute("aria-checked", "false");

    await page.goto("/app/settings/billing");
    await expect(page.getByRole("heading", { name: "Plan and billing" })).toBeVisible();
    await expect(page.getByText("Coming soon — Phase 2")).toBeVisible();
    await expect(page.getByText(/teste grátis/i)).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/desligada-billing.png`, fullPage: true });

    await page.goto("/app/settings/recursos");
    await expect(page.locator('[data-recurso="modulo:banco_externo"]')).toBeVisible();
    await expect(page.getByText("Billing your customers")).toHaveCount(0);
    await page.screenshot({ path: `${EVIDENCE}/desligada-recursos-opcionais.png`, fullPage: true });
  } catch (error) {
    failureOfScenario = error;
    throw error;
  } finally {
    try {
      if (orgId) {
        const r = await db.from("organizations").delete().eq("id", orgId);
        if (r.error) throw r.error;
      }
      if (ownerId) {
        const pa = await db.from("platform_admins").delete().eq("user_id", ownerId);
        if (pa.error) throw pa.error;
        const r = await db.auth.admin.deleteUser(ownerId);
        if (r.error) throw r.error;
      }
    } catch (errorOfCleanup) {
      test.info().annotations.push({ type: "cleanup", description: `limpeza incompleta: org ${orgId ?? "-"}` });
      if (!failureOfScenario) throw errorOfCleanup;
    }
  }
});
