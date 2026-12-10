import { randomUUID } from "node:crypto";

import { test, expect, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const PASSWORD = "MfaOpcional!2026#Deskcomm";
const email = `mfa-${randomUUID().slice(0, 8)}@qa.local`;

let userId = "";
let orgId = "";

test.beforeAll(async () => {
  const { data: created, error } = await svc.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  if (error || !created.user) throw error ?? new Error("sem usuário");
  userId = created.user.id;

  const { data: org, error: e2 } = await svc
    .from("organizations")
    .insert({
      slug: `mfa-opcional-${randomUUID().slice(0, 8)}`,
      display_name: "Empresa Sem MFA",
      legal_name: "Empresa Sem MFA",
      status: "active",
      created_by: userId,
      onboarded_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (e2 || !org) throw e2 ?? new Error("sem org");
  orgId = org.id as string;

  await svc.from("user_organizations").insert({
    organization_id: orgId,
    user_id: userId,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
});

test.afterAll(async () => {
  if (orgId) await svc.from("user_organizations").delete().eq("organization_id", orgId);
  if (orgId) {
    await svc.from("crm_stages").delete().eq("organization_id", orgId);
    await svc.from("crm_pipelines").delete().eq("organization_id", orgId);
    await svc.from("organizations").delete().eq("id", orgId);
  }
  if (userId) await svc.auth.admin.deleteUser(userId);
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

const BLOQUEADOR = /Configure a verificação em duas etapas/i;

test.describe.configure({ mode: "serial", timeout: 90_000 });

test.describe("two-step verification is choice, not imposition", () => {
  test("admin enters the system without being stopped", async ({ page }) => {
    await signIn(page);
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    await expect(page.locator("body")).not.toContainText(BLOQUEADOR);
  });

  test("and the Security screen offers ON — this was previously unachievable", async ({ page }) => {
    await signIn(page);
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    await page.goto("/app/settings/security");

    await expect(page.getByText("Disabled")).toBeVisible();
    await page.getByRole("button", { name: /^ativar$/i }).click();

    await expect(page.getByRole("heading", { name: BLOQUEADOR })).toBeVisible();
    await expect(page.locator("#mfa-title").locator("..")).toContainText(
      /a cada login, além da senha/i,
    );
  });

  test("the admin can DEMAND from the team — and the demand really sticks", async ({ page }) => {
    await signIn(page);
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    await page.goto("/app/settings/security");

    await page.locator("#mfa-papel-minimo").selectOption("admin");
    await page.getByRole("button", { name: /^salvar$/i }).click();
    await page.waitForLoadState("networkidle");

    const { data: org } = await svc
      .from("organizations")
      .select("settings")
      .eq("id", orgId)
      .maybeSingle();
    const settings = org?.settings as {
      security?: { mfa_required?: boolean; mfa_required_min_role?: string };
    } | null;
    expect(settings?.security?.mfa_required).toBe(true);
    expect(settings?.security?.mfa_required_min_role).toBe("admin");

    await page.goto("/app/inbox");
    await expect(page.locator("body")).toContainText(BLOQUEADOR);
  });

  test("turning off the requirement returns access", async ({ page }) => {
    await svc
      .from("organizations")
      .update({ settings: { security: { mfa_required: false } } })
      .eq("id", orgId);

    await signIn(page);
    await page.waitForURL(/\/app\//, { timeout: 30_000 });
    await expect(page.locator("body")).not.toContainText(BLOQUEADOR);
  });
});
