import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect } from "./helpers/test";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";
import { WRITE_NOTICE } from "../../lib/external-db/dialetos/mysql/grants";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "banco-externo-mysql-na-tela");
function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

const suffix = randomUUID().slice(0, 6);
const NAME_MYSQL = `Conexão E2E mysql ${suffix}`;
const NAME_PG = `Conexão E2E pg ${suffix}`;
const KEY_MODULE = "MODULO_BANCO_EXTERNO";

test.use({ viewport: { width: 1600, height: 900 } });
test.describe.configure({ timeout: 300_000 });

let creds: E2eCredentials;
let idMysql: string;
let idPg: string;
let moduleBefore: string | null = null;

async function seedConnection(date: Record<string, unknown>): Promise<string> {
  const created = await db
    .from("external_db_connections")
    .insert({
      organization_id: (await orgId()),
      host: "banco.exemplo.invalid",
      port: 5432,
      database_name: "e2e",
      username: "leitor",
      password_encrypted: "\\x00",
      password_iv: "\\x00",
      password_tag: "\\x00",
      source_mode: "list",
      sources: [],
      ...date,
    })
    .select("id")
    .single();
  if (created.error ?? !created.data) throw created.error ?? new Error("não semeou a conexão");
  return (created.data as { id: string }).id;
}

async function orgId(): Promise<string> {
  const org = await db.from("organizations").select("id").eq("slug", "e2e-test-org").single();
  if (org.error ?? !org.data) throw org.error ?? new Error('organização "e2e-test-org" não encontrada');
  return (org.data as { id: string }).id;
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

  idMysql = await seedConnection({
    label: NAME_MYSQL,
    db_type: "mysql",
    port: 3306,
    last_test_ok: true,
    last_test_aviso: WRITE_NOTICE,
  });
  idPg = await seedConnection({ label: NAME_PG, db_type: "postgres" });
});

test.afterAll(async () => {
  await db.from("external_db_connections").delete().in("id", [idMysql, idPg]);
  if (moduleBefore === null) {
    await db.from("platform_config").delete().eq("chave", KEY_MODULE);
  } else {
    await db.from("platform_config").upsert(
      { chave: KEY_MODULE, valor: moduleBefore, eh_segredo: false, semeado_do_env: false },
      { onConflict: "chave" },
    );
  }
});

test.describe("Engine and on-screen warning", () => {
  test("1. The list shows the engine seal and warning only where there is a warning", async ({ page }) => {
    creds = await loginAsAdmin(page, creds);
    await page.goto("/app/integracao-dados");
    const cardMysql = page.locator("div.p-4", { has: page.getByRole("link", { name: NAME_MYSQL }) });
    await expect(cardMysql.getByText("MySQL", { exact: true })).toBeVisible();
    await expect(cardMysql.getByText(WRITE_NOTICE)).toBeVisible();
    const cardPg = page.locator("div.p-4", { has: page.getByRole("link", { name: NAME_PG }) });
    await expect(cardPg.getByText("PostgreSQL", { exact: true })).toBeVisible();
    await expect(cardPg.getByText(WRITE_NOTICE)).toHaveCount(0);
    await page.screenshot({ path: evidence("01-lista.png") });
  });

  test("2. edit shows the engine locked and its door", async ({ page }) => {
    creds = await loginAsAdmin(page, creds);
    await page.goto("/app/integracao-dados");
    const cardMysql = page.locator("div.p-4", { has: page.getByRole("link", { name: NAME_MYSQL }) });
    await cardMysql.getByRole("button", { name: "Edit" }).click();
    await expect(page.locator("#ext-motor")).toBeDisabled();
    await expect(page.locator("#ext-motor")).toContainText("MySQL");
    await expect(page.getByText(/O tipo de banco não muda depois de criado/)).toBeVisible();
    await expect(page.locator("#ext-port")).toHaveValue("3306");
    await page.screenshot({ path: evidence("02-editar.png") });
    await page.keyboard.press("Escape");
  });

  test("3. create suggests the engine port, but does not change what the person typed", async ({ page }) => {
    creds = await loginAsAdmin(page, creds);
    await page.goto("/app/integracao-dados");
    await page.getByRole("button", { name: "New connection" }).click();
    await expect(page.locator("#ext-port")).toHaveValue("5432");
    await page.locator("#ext-motor").click();
    await page.getByRole("option", { name: "MySQL" }).click();
    await expect(page.locator("#ext-port")).toHaveValue("3306");
    await expect(page.getByText(/No MySQL, conecte com um usuário só de leitura/)).toBeVisible();
    await expect(page.getByTestId("como-criar-acesso")).toBeVisible();
    await page.getByTestId("como-criar-acesso").locator("summary").click();
    await expect(page.getByTestId("como-criar-acesso").getByText(/CREATE USER 'crm_leitura'/)).toBeVisible();
    await expect(page.getByTestId("como-criar-acesso").getByText(/GRANT SELECT ON NOME_DO_BANCO/)).toBeVisible();
    const width = await page.getByRole("dialog").evaluate((d) => ({ scrollWidth: d.scrollWidth, clientWidth: d.clientWidth }));
    expect(width.scrollWidth, `a janela rola na horizontal: ${JSON.stringify(width)}`).toBeLessThanOrEqual(width.clientWidth);
    await page.screenshot({ path: evidence("03-guia-aberto.png") });
    await page.locator("#ext-port").fill("3307");
    await page.locator("#ext-motor").click();
    await page.getByRole("option", { name: "PostgreSQL" }).click();
    await expect(page.getByTestId("como-criar-acesso")).toHaveCount(0);
    await expect(page.locator("#ext-port")).toHaveValue("3307");
    await page.screenshot({ path: evidence("03-novo.png") });
  });
});
