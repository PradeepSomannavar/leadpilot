import { randomUUID } from "node:crypto";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const svc = createClient(URL, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

const PASSWORD = "Confiavel!2026#Deskcomm";
const email = `confiavel-${randomUUID().slice(0, 8)}@qa.local`;
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence", "mfa-dispositivo-confiavel");
const COOKIE = "mfa_dispositivo_confiavel";

let userId = "";
let orgId = "";
let secret = "";

test.beforeAll(async () => {
  const { data: created, error } = await svc.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error || !created.user) throw error ?? new Error("sem usuário");
  userId = created.user.id;

  const { data: org, error: e2 } = await svc
    .from("organizations")
    .insert({
      slug: `confiavel-${randomUUID().slice(0, 8)}`,
      display_name: "Empresa Confiável",
      legal_name: "Empresa Confiável",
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

  const anon = createClient(URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: e3 } = await anon.auth.signInWithPassword({ email, password: PASSWORD });
  if (e3) throw e3;
  const { data: factor, error: e4 } = await anon.auth.mfa.enroll({ factorType: "totp", friendlyName: "e2e" });
  if (e4 || !factor) throw e4 ?? new Error("sem fator");
  secret = factor.totp.secret;
  const { error: e5 } = await anon.auth.mfa.challengeAndVerify({ factorId: factor.id, code: generateTotp(secret) });
  if (e5) throw e5;
  await anon.auth.signOut();
});

test.afterAll(async () => {
  if (orgId) {
    await svc.from("user_organizations").delete().eq("organization_id", orgId);
    await svc.from("crm_stages").delete().eq("organization_id", orgId);
    await svc.from("crm_pipelines").delete().eq("organization_id", orgId);
    await svc.from("organizations").delete().eq("id", orgId);
  }
  if (userId) await svc.auth.admin.deleteUser(userId);
});

async function signInWithPassword(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
}

async function sessionEnded(page: Page): Promise<void> {
  const trust = (await page.context().cookies()).filter((c) => c.name === COOKIE);
  await page.context().clearCookies();
  await page.context().addCookies(trust);
}

async function typeCode(page: Page): Promise<void> {
  if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 300);
  await page.locator('input[aria-label="Dígito 1"]').click();
  await page.keyboard.type(generateTotp(secret), { delay: 40 });
}

test.describe.configure({ mode: "serial", timeout: 120_000 });

test("select 'trust', exit and return: enter without the code, and the bank accepts the session", async ({ page }) => {
  await signInWithPassword(page);
  await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });
  await page.getByLabel("Trust this device for 30 days").check();
  await page.screenshot({ path: path.join(EVIDENCE, "1-codigo-com-confiar.png") });
  await typeCode(page);
  await page.waitForURL(/\/app\//, { timeout: 30_000 });

  const trust = (await page.context().cookies()).find((c) => c.name === COOKIE);
  expect(trust?.httpOnly).toBe(true);

  await sessionEnded(page);
  await signInWithPassword(page);
  await page.waitForURL(/\/app\//, { timeout: 30_000 });
  expect(page.url()).not.toContain("/login/mfa");
  await page.screenshot({ path: path.join(EVIDENCE, "2-entrou-sem-codigo.png") });

  const r = await page.request.get("/api/v1/tags/vocabulario");
  expect(r.status(), JSON.stringify(await r.json())).toBe(200);
});

test("Security shows the device; forgetting makes the code return", async ({ page }) => {
  await signInWithPassword(page);
  await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });
  await page.getByLabel("Trust this device for 30 days").check();
  await typeCode(page);
  await page.waitForURL(/\/app\//, { timeout: 30_000 });

  await page.goto("/app/settings/security");
  await expect(page.getByRole("heading", { name: "Trusted devices" })).toBeVisible();
  await expect(page.getByText(/Confiável até/).first()).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "3-seguranca-lista.png"), fullPage: true });
  await page.getByRole("button", { name: "Forget all devices" }).click();
  await expect(page.getByText("No trusted devices.")).toBeVisible();

  await sessionEnded(page);
  await signInWithPassword(page);
  await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });
  await page.screenshot({ path: path.join(EVIDENCE, "4-esquecido-pede-codigo.png") });
});
