
import { test, expect, type Page } from "./helpers/test";

test.describe.configure({ timeout: 60_000 });

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

import { createClient } from "@supabase/supabase-js";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });

const KEY_MODULE = "MODULO_BANCO_EXTERNO";
const WAIT = 30_000;

const suffix = Date.now().toString(36).slice(-4);
const NAME_OF_CONNECTION = `Conexão E2E receitas ${suffix}`;
let creds: E2eCredentials;
let connectionId: string;
let moduleBefore: string | null = null;

test.use({ viewport: { width: 1600, height: 900 } });

async function loginHowAgent(page: Page, creds: E2eCredentials): Promise<void> {
  const user = creds.users.agent;
  expect(user?.email, "sem `users.agent` em .e2e-creds.json — rode seed-e2e-credentials.ts").toBeTruthy();
  await page.goto("/login");
  await page.locator("#email").fill(user!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//, { timeout: 30_000 });
}

async function readConnection(): Promise<{ db_type: string; receitas: unknown[] }> {
  const { data: date, error } = await db
    .from("external_db_connections")
    .select("db_type, receitas")
    .eq("id", connectionId)
    .single();
  if (error ?? !date) throw error ?? new Error("conexão semeada sumiu do banco");
  return date as { db_type: string; receitas: unknown[] };
}

test.beforeAll(async () => {
  creds = readCredentials();

  const mod = await db.from("platform_config").select("valor").eq("chave", KEY_MODULE).maybeSingle();
  if (mod.error) throw mod.error;
  moduleBefore = (mod.data?.valor as string | null) ?? null;
  const call = await db
    .from("platform_config")
    .upsert({ chave: KEY_MODULE, valor: "ligado", eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" });
  if (call.error) throw call.error;

  const org = await db.from("organizations").select("id").eq("slug", "e2e-test-org").single();
  if (org.error ?? !org.data) throw org.error ?? new Error('organização "e2e-test-org" não encontrada');

  const created = await db
    .from("external_db_connections")
    .insert({
      organization_id: (org.data as { id: string }).id,
      label: NAME_OF_CONNECTION,
      host: "banco.exemplo.invalid",
      port: 3306,
      database_name: "e2e",
      username: "leitor",
      password_encrypted: "\\x00",
      password_iv: "\\x00",
      password_tag: "\\x00",
      ssl_mode: "require",
      enabled: true,
      db_type: "mysql",
      receitas: [],
    })
    .select("id")
    .single();
  if (created.error ?? !created.data) throw created.error ?? new Error("não semeou a conexão");
  connectionId = (created.data as { id: string }).id;
});

test.afterAll(async () => {
  await db.from("external_db_connections").delete().eq("id", connectionId);
  if (moduleBefore === null) {
    await db.from("platform_config").delete().eq("chave", KEY_MODULE);
  } else {
    await db.from("platform_config").upsert(
      { chave: KEY_MODULE, valor: moduleBefore, eh_segredo: false, semeado_do_env: false },
      { onConflict: "chave" },
    );
  }
});

test("admin adds woocommerce recipe, saves and persists after reload", async ({ page }) => {
  await loginAsAdmin(page, creds);
  await page.goto(`/app/integracao-dados/${connectionId}`);

  await expect(page.getByText("Ready-made recipes")).toBeVisible({ timeout: WAIT });

  await page.getByRole("button", { name: /adicionar receita/i }).click();
  await page.getByRole("button", { name: /produtos da loja woocommerce/i }).click();

  await page.getByLabel(/nome da receita/i).fill("Produtos da loja");
  await page.getByLabel(/descrição/i).fill("Produtos publicados do WooCommerce");
  await page.getByLabel(/prefixo das tabelas/i).fill("wp_");

  await page.getByRole("button", { name: /salvar/i }).click();
  await expect(page.getByText("Saved.")).toBeVisible({ timeout: WAIT });

  await page.reload();
  await expect(page.getByText("Produtos da loja")).toBeVisible({ timeout: WAIT });
  await expect(page.getByText("wp_")).toBeVisible({ timeout: WAIT });

  const row = await readConnection();
  expect(row.db_type).toBe("mysql");
  expect(Array.isArray(row.receitas)).toBe(true);
  expect(row.receitas).toHaveLength(1);
  expect(((row.receitas as { receita: string }[])[0]!).receita).toBe("woocommerce-produtos");
});

test("user agent does not see the save button", async ({ page }) => {
  await loginAsAdmin(page, creds);
  await page.goto(`/app/integracao-dados/${connectionId}`);
  await expect(page.getByText("Ready-made recipes")).toBeVisible({ timeout: WAIT });
  await page.getByRole("button", { name: /adicionar receita/i }).click();
  await page.getByRole("button", { name: /produtos da loja woocommerce/i }).click();
  await page.getByLabel(/nome da receita/i).fill("Produtos da loja");
  await page.getByLabel(/descrição/i).fill("Produtos publicados do WooCommerce");
  await page.getByLabel(/prefixo das tabelas/i).fill("wp_");
  await page.getByRole("button", { name: /salvar/i }).click();
  await expect(page.getByText("Saved.")).toBeVisible({ timeout: WAIT });

  await page.context().clearCookies();
  await loginHowAgent(page, creds);
  await page.goto(`/app/integracao-dados/${connectionId}`);

  await expect(page.getByText("Ready-made recipes")).toBeVisible({ timeout: WAIT });
  await expect(page.getByRole("button", { name: /salvar/i, exact: false })).not.toBeVisible();
  await expect(page.getByRole("button", { name: /adicionar receita/i })).not.toBeVisible();
});

test("preview with unreachable bank shows readable message", async ({ page }) => {
  await loginAsAdmin(page, creds);
  await page.goto(`/app/integracao-dados/${connectionId}`);

  await expect(page.getByText("Ready-made recipes")).toBeVisible({ timeout: WAIT });

  await page.getByRole("button", { name: /pré-visualizar/i }).first().click();
  await page.waitForTimeout(2_000);

  await expect(
    page.locator("body").filter({ hasText: /não foi possível consultar|banco de origem|conexão/i }),
  ).toBeVisible({ timeout: WAIT });
});
