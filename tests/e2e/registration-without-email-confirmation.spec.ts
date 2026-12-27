import { randomUUID } from "node:crypto";

import { test, expect } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const svc = createClient(URL_SUPABASE, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});

const PASSWORD = "CadastroSemConfirmar!2026#Deskcomm";
const NAME_OF_COMPANY = "Plata Iphones E2E";

const usersCreated: string[] = [];
const orgsCreated: string[] = [];

test.beforeAll(async () => {
  const r = await fetch(`${URL_SUPABASE}/auth/v1/settings`, {
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
  });
  const settings = (await r.json()) as { mailer_autoconfirm?: boolean };
  expect(
    settings.mailer_autoconfirm,
    "precondição ausente: o provedor local ainda exige confirmação de e-mail " +
      "(GOTRUE_MAILER_AUTOCONFIRM=false). Ver o cabeçalho desta spec.",
  ).toBe(true);
});

test.afterAll(async () => {
  for (const id of orgsCreated) {
    await svc.from("user_organizations").delete().eq("organization_id", id);
    await svc.from("crm_stages").delete().eq("organization_id", id);
    await svc.from("crm_pipelines").delete().eq("organization_id", id);
    await svc.from("organizations").delete().eq("id", id);
  }
  for (const id of usersCreated) await svc.auth.admin.deleteUser(id);
});

async function idOfUser(email: string): Promise<string> {
  const { data: date } = await svc.auth.admin.listUsers();
  const u = date.users.find((x) => x.email === email);
  if (!u) throw new Error(`usuário ${email} não chegou ao banco`);
  usersCreated.push(u.id);
  return u.id;
}

test("⭐ registration does not require you to wait for an email that will not arrive", async ({ page }) => {
  const email = `sem-confirmar-${randomUUID().slice(0, 8)}@qa.local`;

  await page.goto("/signup");
  await page.locator("#org_name").fill(NAME_OF_COMPANY);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#password_confirm").fill(PASSWORD);
  await page.getByRole("button", { name: /criar conta/i }).click();

  await expect(page).toHaveURL(/\/get-started/, { timeout: 30_000 });
  await expect(
    page.getByText(/Enviamos um link de confirmação/i),
    "a instrução impossível continuou na tela",
  ).toHaveCount(0);

  await expect(page.getByLabel(/Nome da empresa/i)).toHaveValue(NAME_OF_COMPANY);

  const idUser = await idOfUser(email);
  await page.getByRole("button", { name: /Continuar para o onboarding/i }).click();
  await expect(page).toHaveURL(/\/onboarding\/welcome/, { timeout: 40_000 });

  const { data: bond, error: bondError } = await svc
    .from("user_organizations")
    .select("organization_id, role, organizations!user_organizations_organization_id_fkey(display_name)")
    .eq("user_id", idUser)
    .maybeSingle();
  expect(bondError, "a consulta do vínculo precisa ser válida, sem embed ambíguo").toBeNull();
  expect(bond, "a tela navegou sem provisionar organização nenhuma").not.toBeNull();
  const v = bond as unknown as {
    organization_id: string;
    role: string;
    organizations: { display_name: string } | { display_name: string }[];
  };
  orgsCreated.push(v.organization_id);
  expect(v.role).toBe("admin");
  const org = Array.isArray(v.organizations) ? v.organizations[0] : v.organizations;
  expect(org?.display_name).toBe(NAME_OF_COMPANY);
});

test("⭐ whoever registers FOR AN INVITATION will accept it, not open their own company", async ({
  page,
}) => {
  const { data: org, error } = await svc
    .from("organizations")
    .insert({
      slug: `convite-sem-confirmar-${randomUUID().slice(0, 8)}`,
      display_name: "Empresa Que Convidou",
      legal_name: "Empresa Que Convidou",
      status: "active",
    })
    .select("id")
    .single();
  if (error || !org) throw error ?? new Error("sem organização que convida");
  orgsCreated.push(org.id as string);

  const email = `convidado-sem-confirmar-${randomUUID().slice(0, 8)}@qa.local`;
  const { signInviteToken } = await import("@/lib/auth/invite-token");
  const token = signInviteToken({
    invite_id: randomUUID(),
    email,
    organization_id: org.id as string,
    role: "agent",
    exp: Math.floor(Date.now() / 1000) + 3600,
  });

  await page.goto(`/signup?invite=${encodeURIComponent(token)}`);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#password_confirm").fill(PASSWORD);
  await page.getByRole("button", { name: /criar conta/i }).click();

  await expect(page).toHaveURL(/\/team\/accept-invite\//, { timeout: 30_000 });
  await idOfUser(email);
});
