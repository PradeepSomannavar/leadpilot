import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect, type Page } from "./helpers/test";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });

const EVIDENCE = path.join(process.cwd(), "evidence", "banco-externo-painel-das-fontes");
function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

const suffix = randomUUID().slice(0, 6);
const NAME_OF_CONNECTION = `Conexão E2E fontes ${suffix}`;
const KEY_MODULE = "MODULO_BANCO_EXTERNO";

test.use({ viewport: { width: 1600, height: 900 } });
test.describe.configure({ timeout: 300_000 });

const CATALOG = [
  {
    schema: "public",
    nome: "pedidos",
    tipo: "tabela",
    colunas: [
      { nome: "id", tipo: "text", nulavel: true, posicao: 1 },
      { nome: "telefone", tipo: "text", nulavel: true, posicao: 2 },
      { nome: "total", tipo: "text", nulavel: true, posicao: 3 },
    ],
    chavePrimaria: ["id"],
    estimativaLinhas: 10,
  },
  {
    schema: "public",
    nome: "wp_users",
    tipo: "tabela",
    colunas: [
      { nome: "id", tipo: "text", nulavel: true, posicao: 1 },
      { nome: "user_pass", tipo: "text", nulavel: true, posicao: 2 },
    ],
    chavePrimaria: ["id"],
    estimativaLinhas: 10,
  },
];

let creds: E2eCredentials;
let connectionId: string;
let moduleBefore: string | null = null;

const calls = { catalog: 0 };

async function simularCatalog(page: Page): Promise<void> {
  await page.route("**/api/v1/external-db/connections/*/catalog", async (route) => {
    calls.catalog += 1;
    await route.fulfill({ json: { data: { tabelas: CATALOG } } });
  });
  await page.route("**/api/v1/external-db/connections/*/schemas", async (route) => {
    await route.fulfill({ json: { data: { tabelas: CATALOG } } });
  });
}

function urlOfPanel(): string {
  return `/app/integracao-dados/${connectionId}?fontes=1`;
}

async function readRowOfDatabase(): Promise<{ source_mode: string; sources: unknown[] }> {
  const { data: date, error } = await db
    .from("external_db_connections")
    .select("source_mode, sources")
    .eq("id", connectionId)
    .single();
  if (error ?? !date) throw error ?? new Error("conexão semeada sumiu do banco");
  return date as { source_mode: string; sources: unknown[] };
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
      port: 5432,
      database_name: "e2e",
      username: "leitor",
      password_encrypted: "\\x00",
      password_iv: "\\x00",
      password_tag: "\\x00",
      source_mode: "list",
      sources: [],
      customer_key_column: "telefone",
      customer_key_kind: "phone",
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

test.describe("Dashboard — what the assistant can see", () => {
  test.describe.configure({ mode: "serial" });
  test("2. admin, first impression: empty list shows banner and badge", async ({ page }) => {
    await simularCatalog(page);
    creds = await loginAsAdmin(page, creds);
    await page.goto(urlOfPanel());
    await expect(
      page.getByText("You still need to choose what the assistant can read. Until then, it doesn't see anything in this database."),
    ).toBeVisible();
    await expect(page.getByText("Nothing allowed")).toBeVisible();
    await page.screenshot({ path: evidence("01-vazio.png") });
  });

  test("3. mark and save writes the explicit columns", async ({ page }) => {
    await simularCatalog(page);
    creds = await loginAsAdmin(page, creds);
    await page.goto(urlOfPanel());
    await page.getByRole("checkbox", { name: "Liberar public.pedidos" }).click();
    await page.getByRole("button", { name: "Details" }).click();
    const phone = page.getByRole("checkbox", { name: "telefone" });
    await expect(phone).toBeChecked();
    await expect(phone).toBeDisabled();
    await page.getByPlaceholder("E.g.: customer orders, with status and amount").fill("pedidos dos clientes");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("List saved. The assistant is already using the new list.")).toBeVisible();
    await page.screenshot({ path: evidence("02-marcada.png") });

    const row = await readRowOfDatabase();
    expect(row.source_mode).toBe("list");
    expect(row.sources).toEqual([
      { schema: "public", tabela: "pedidos", colunas: ["id", "telefone", "total"], descricao: "pedidos dos clientes" },
    ]);
  });

  test("4. Reloading keeps the mark and the explorer does not shrink", async ({ page }) => {
    await simularCatalog(page);
    creds = await loginAsAdmin(page, creds);
    await page.goto(urlOfPanel());
    await expect(page.getByRole("checkbox", { name: "Liberar public.pedidos" })).toBeChecked();
    await expect(page.getByText("1 table allowed")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Liberar public.pedidos" })).toBeChecked();
    const box = await page.locator("aside").first().boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(300);
  });

  test("5. Everything mode warns you and returns to the list", async ({ page }) => {
    await simularCatalog(page);
    creds = await loginAsAdmin(page, creds);
    await page.goto(urlOfPanel());
    await page.getByRole("radio", { name: "Everything the database user sees" }).click();
    await expect(
      page.getByText("The assistant sees all the tables the database user sees."),
    ).toBeVisible();
    await expect(page.getByRole("checkbox", { name: "Liberar public.pedidos" })).toHaveCount(0);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("List saved. The assistant is already using the new list.")).toBeVisible();
    await page.screenshot({ path: evidence("03-modo-tudo.png") });
    expect((await readRowOfDatabase()).source_mode).toBe("all");

    await page.getByRole("radio", { name: "Only what I check (recommended)" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await readRowOfDatabase()).source_mode, { timeout: 15_000 }).toBe("list");
    const returns = await readRowOfDatabase();
    expect(returns.sources).toHaveLength(1);
  });

  test("6. Those who only read see the list and do not edit or call the catalog", async ({ page }) => {
    calls.catalog = 0;
    await simularCatalog(page);
    await page.context().clearCookies();
    await page.goto("/login");
    await page.locator("#email").fill(creds.users.viewer!.email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app/, { timeout: 30_000 });
    await page.goto(urlOfPanel());
    await expect(page.getByText("public.pedidos")).toBeVisible();
    await expect(page.getByText("pedidos dos clientes")).toBeVisible();
    await expect(page.locator("#fontes input[type=checkbox]")).toHaveCount(0);
    await expect(page.locator("#fontes").getByRole("button", { name: "Save" })).toHaveCount(0);
    expect(calls.catalog).toBe(0);
    await page.screenshot({ path: evidence("04-somente-leitura.png") });
  });

  test("7. Connection list shows summary on card", async ({ page }) => {
    await simularCatalog(page);
    creds = await loginAsAdmin(page, creds);
    await page.goto("/app/integracao-dados");
    const card = page.locator("div.p-4", { has: page.getByRole("link", { name: NAME_OF_CONNECTION }) });
    await expect(card.getByText("1 table allowed")).toBeVisible();
  });
});
