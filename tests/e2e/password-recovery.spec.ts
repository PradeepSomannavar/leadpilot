import { test, expect } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import {
  waitForEmail,
  extractAuthConfirmLink,
  seguirLinkDeAcesso,
  uniqueEmail,
  loadEnvLocal,
} from "./helpers/auth";

const email = uniqueEmail("recovery");
const oldPassword = "SenhaAntiga!123";
const newPassword = "SenhaNova!456";

test.beforeAll(async () => {
  const envLocal = loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? envLocal.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? envLocal.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("SUPABASE_URL/SERVICE_ROLE_KEY ausentes (.env.local)");

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: date, error } = await admin.auth.admin.createUser({
    email,
    password: oldPassword,
    email_confirm: true,
  });
  if (error || !date.user) throw new Error(`seed createUser: ${error?.message}`);

  const slug = `e2e-recovery-${Date.now()}`;
  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({
      slug,
      display_name: "Loja E2E Recovery",
      legal_name: "Loja E2E Recovery",
      status: "active",
      created_by: date.user.id,
    })
    .select("id")
    .single();
  if (orgError || !org) throw new Error(`seed org: ${orgError?.message}`);

  const { error: memberError } = await admin.from("user_organizations").insert({
    user_id: date.user.id,
    organization_id: org.id,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  if (memberError) throw new Error(`seed membership: ${memberError.message}`);
});

test("recover password: forgot → email → new password → login with new", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);

  await page.goto("/login");
  await page.getByRole("link", { name: "Forgot my password" }).click();
  await expect(page).toHaveURL(/\/login\/forgot$/);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible();

  const html = await waitForEmail(email, "Redefinir senha");
  const link = extractAuthConfirmLink(html, baseURL!);
  await seguirLinkDeAcesso(page, link);
  await expect(page).toHaveURL(/\/login\/reset/);

  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Set new password" }).click();
  await expect(page).toHaveURL(/\/login\?reset=success/);
  await expect(page.getByText("Senha redefinida com sucesso")).toBeVisible();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText("Incorrect email or password.")).toBeVisible();

  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/(app|onboarding)\//, { timeout: 30_000 });
  await expect(page).not.toHaveURL(/\/login/);
});
