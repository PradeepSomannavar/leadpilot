import { createClient } from "@supabase/supabase-js";
import { expect, test } from "./helpers/test";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

test.describe.configure({ timeout: 180_000 });

interface CredsWithId {
  password: string;
  users: Record<string, { id: string; email: string } | undefined>;
}

const creds = readCredentials() as unknown as CredsWithId;
const target = creds.users.viewer;

async function reporState(revokedAt: string | null): Promise<void> {
  if (!target) throw new Error(".e2e-creds.json sem o usuário `viewer`");
  const r = await db
    .from("user_organizations")
    .update({ revoked_at: revokedAt })
    .eq("user_id", target.id);
  if (r.error) throw r.error;
}

test.beforeEach(async () => {
  await reporState(null);
});

test.afterAll(async () => {
  await reporState(null);
});

test("revoke paints the line BEFORE the server responds", async ({ page }) => {
  if (!target) throw new Error(".e2e-creds.json sem o usuário `viewer`");
  await loginAsAdmin(page, readCredentials());
  await page.goto("/app/team?aba=membros");

  const row = page.locator("tr").filter({ hasText: target.email });
  await expect(row.getByText("Accepted", { exact: true })).toBeVisible({ timeout: 20_000 });

  let release: (() => void) | undefined;
  const prey = new Promise<void>((r) => (release = r));
  let orderCame = false;
  await page.route("**/api/v1/team/*/revoke", async (route) => {
    orderCame = true;
    await prey;
    await route.continue();
  });

  await row.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Revoke access" }).click();
  await page.getByRole("button", { name: "Revoke", exact: true }).click();

  await expect(
    row.getByText("Revoked", { exact: true }),
    "a linha não mudou enquanto o servidor ainda não respondeu — a pintura otimista saiu",
  ).toBeVisible({ timeout: 3_000 });
  expect(orderCame, "o pedido nem chegou a sair — o teste mediu outra coisa").toBe(true);

  await page.screenshot({
    path: "evidence/triagem-14set/719-revogado-antes-da-resposta.png",
    fullPage: false,
  });

  release?.();
  await expect(page.getByText("Access revoked.")).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect(
    page.locator("tr").filter({ hasText: target.email }).getByText("Revoked", { exact: true }),
  ).toBeVisible({ timeout: 20_000 });
});

test("the server's refusal UNDOES the painting to return access", async ({ page }) => {
  if (!target) throw new Error(".e2e-creds.json sem o usuário `viewer`");
  await reporState(new Date().toISOString());
  await loginAsAdmin(page, readCredentials());
  await page.goto("/app/team?aba=membros");

  const row = page.locator("tr").filter({ hasText: target.email });
  await expect(row.getByText("Revoked", { exact: true })).toBeVisible({ timeout: 20_000 });

  await page.route("**/api/v1/team/*/reactivate", async (route) => {
    await new Promise((r) => setTimeout(r, 1_200));
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "internal_error", message: "recusa forçada pelo teste" },
      }),
    });
  });

  let releaseList: (() => void) | undefined;
  const listPrey = new Promise<void>((r) => (releaseList = r));
  await page.route("**/api/v1/team", async (route) => {
    await listPrey;
    await route.continue();
  });

  await row.getByRole("button", { name: "Actions" }).click();
  await page.getByRole("menuitem", { name: "Restore access" }).click();

  await expect(
    row.getByText("Accepted", { exact: true }),
    "devolver acesso não pintou a linha antes da resposta",
  ).toBeVisible({ timeout: 1_000 });

  await expect(
    row.getByText("Revoked", { exact: true }),
    "o servidor recusou e a tela continuou dizendo que o acesso voltou",
  ).toBeVisible({ timeout: 10_000 });
  await page.screenshot({
    path: "evidence/triagem-14set/719-rollback-apos-recusa.png",
    fullPage: false,
  });

  releaseList?.();
});
