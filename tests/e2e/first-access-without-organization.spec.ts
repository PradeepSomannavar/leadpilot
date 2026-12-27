import { randomUUID } from "node:crypto";

import { test, expect, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const PASSWORD = "PrimeiroAcesso!2026#Deskcomm";

const emailOrphan = `orfao-${randomUUID().slice(0, 8)}@qa.local`;
const emailWithOrg = `comorg-${randomUUID().slice(0, 8)}@qa.local`;

let idOrphan = "";
let idWithOrg = "";
let orgId = "";
let orgCreatedId = "";

test.beforeAll(async () => {
  const { data: orphan, error: e1 } = await svc.auth.admin.createUser({
    email: emailOrphan,
    password: PASSWORD,
    email_confirm: true,
  });
  if (e1 || !orphan.user) throw e1 ?? new Error("sem usuário órfão");
  idOrphan = orphan.user.id;

  const { data: withOrg, error: e2 } = await svc.auth.admin.createUser({
    email: emailWithOrg,
    password: PASSWORD,
    email_confirm: true,
  });
  if (e2 || !withOrg.user) throw e2 ?? new Error("sem usuário de controle");
  idWithOrg = withOrg.user.id;

  const { data: org, error: e3 } = await svc
    .from("organizations")
    .insert({
      slug: `primeiro-acesso-${randomUUID().slice(0, 8)}`,
      display_name: "Empresa Que Já Existe",
      legal_name: "Empresa Que Já Existe",
      status: "active",
      created_by: idWithOrg,
      onboarded_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (e3 || !org) throw e3 ?? new Error("sem org de controle");
  orgId = org.id as string;

  await svc.from("user_organizations").insert({
    organization_id: orgId,
    user_id: idWithOrg,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
});

test.afterAll(async () => {
  for (const id of [orgId, orgCreatedId].filter(Boolean)) {
    await svc.from("user_organizations").delete().eq("organization_id", id);
    await svc.from("crm_stages").delete().eq("organization_id", id);
    await svc.from("crm_pipelines").delete().eq("organization_id", id);
    await svc.from("organizations").delete().eq("id", id);
  }
  for (const id of [idOrphan, idWithOrg].filter(Boolean)) {
    await svc.auth.admin.deleteUser(id);
  }
});

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/(app|onboarding|get-started)/, { timeout: 30_000 });
}

test.describe("confirmed and unorganized account", () => {
  test("⭐ onboarding door leads to exit, not back to login", async ({ page }) => {
    await signIn(page, emailOrphan);
    await page.goto("/onboarding");
    await expect(page).toHaveURL(/\/get-started/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Configure sua organização/i })).toBeVisible();
  });

  test("⭐ the welcome door (the layout) leads to the same place", async ({ page }) => {
    await signIn(page, emailOrphan);
    await page.goto("/onboarding/welcome");
    await expect(page).toHaveURL(/\/get-started/, { timeout: 20_000 });
  });

  test("⭐ Inbox's empty state offers the port, and it works", async ({ page }) => {
    await signIn(page, emailOrphan);
    await page.goto("/app/inbox");
    const port = page.getByRole("link", { name: /Configurar minha organização/i });
    await expect(port).toBeVisible({ timeout: 20_000 });
    await port.click();
    await expect(page).toHaveURL(/\/get-started/, { timeout: 20_000 });
  });

  test("⭐ recovery COMPLETES: enter your name and go to onboarding", async ({ page }) => {
    await signIn(page, emailOrphan);
    await page.goto("/get-started");
    await page.getByLabel(/Nome da empresa/i).fill("Clínica Recuperada E2E");
    await page.getByRole("button", { name: /Continuar para o onboarding/i }).click();

    await expect(page).toHaveURL(/\/onboarding\/welcome/, { timeout: 40_000 });

    const { data: date, error } = await svc
      .from("user_organizations")
      .select("organization_id, role, organizations!user_organizations_organization_id_fkey(display_name)")
      .eq("user_id", idOrphan)
      .maybeSingle();
    expect(error, "a consulta do vínculo precisa ser válida, sem embed ambíguo").toBeNull();
    expect(date, "nenhum vínculo foi criado — a tela navegou sem provisionar").not.toBeNull();
    const bond = date as unknown as {
      organization_id: string;
      role: string;
      organizations: { display_name: string } | { display_name: string }[];
    };
    orgCreatedId = bond.organization_id;
    expect(bond.role).toBe("admin");
    const org = Array.isArray(bond.organizations)
      ? bond.organizations[0]
      : bond.organizations;
    expect(org?.display_name).toBe("Clínica Recuperada E2E");
  });
});

test.describe("CONTROL — those who already have organization are not sent to the exit", () => {
  test("⭐ typing /get-started with organization active returns to the app", async ({ page }) => {
    await signIn(page, emailWithOrg);
    await page.goto("/get-started");
    await expect(page).toHaveURL(/\/app\/inbox/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Configure sua organização/i })).toHaveCount(0);
  });

  test("the onboarding of those who have an organization DOES NOT fall under /get-started", async ({ page }) => {
    await signIn(page, emailWithOrg);
    await page.goto("/onboarding");
    await expect(page).not.toHaveURL(/\/get-started/, { timeout: 20_000 });
  });
});
