import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

const ROOT = path.resolve(__dirname, "../..");
const CREDS_PATH = path.join(ROOT, ".e2e-creds.json");

interface Zone {
  org_a_id: string;
  org_a_nome: string;
  org_a_contato: string;
  org_a_lead: string;
  org_a_funil_id: string;
  org_a_etapa: string;
  org_b_id: string;
  org_b_nome: string;
  org_b_contato: string;
  org_b_lead: string;
  usuario_email: string;
}
interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string } | undefined>;
  zona_de_perigo?: Zone;
}

function seed(): Creds {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-zona-de-perigo.ts"], {
    stdio: "inherit",
    cwd: ROOT,
  });
  const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.zona_de_perigo) throw new Error("o seed não gravou o bloco `zona_de_perigo`");
  return c;
}

function databaseOfTeste() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "sem NEXT_PUBLIC_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY no processo de teste — " +
        "o playwright.config publica o .env.e2e aqui; se sumiu, a conferência no banco é cega",
    );
  }
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

const TABLES = [
  "messages",
  "conversations",
  "calendar_appointments",
  "orders",
  "crm_leads",
  "contacts",
] as const;

async function countEverything(orgId: string): Promise<Record<string, number>> {
  const db = databaseOfTeste();
  const saida: Record<string, number> = {};
  for (const table of TABLES) {
    const { count, error } = await db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId);
    if (error) throw new Error(`contar ${table}: ${error.message}`);
    saida[table] = count ?? 0;
  }
  return saida;
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
}

async function switchTo(page: Page, orgId: string) {
  const selector = page.getByTestId("tenant-switcher");
  await expect(selector).toBeVisible({ timeout: 20_000 });
  await selector.click();
  await page.getByTestId(`tenant-switcher-item-${orgId}`).click();
  await expect(selector).toBeEnabled({ timeout: 60_000 });
}

test.describe.configure({ timeout: 180_000 });

test("the admin resets his organization's data on the screen — and the neighbor doesn't feel a thing", async ({
  page,
}) => {
  const creds = seed();
  const z = creds.zona_de_perigo!;

  const before = await countEverything(z.org_a_id);
  const beforeB = await countEverything(z.org_b_id);
  for (const table of TABLES) {
    expect(before[table], `o fixture de A não tem ${table} — a spec não provaria nada`).toBeGreaterThan(0);
    expect(beforeB[table], `o fixture de B não tem ${table}`).toBeGreaterThan(0);
  }

  await signIn(page, z.usuario_email, creds.password);
  await page.goto("/app/inbox");
  await switchTo(page, z.org_a_id);

  await page.goto("/app/contacts");
  await expect(page.getByText(z.org_a_contato)).toBeVisible({ timeout: 30_000 });
  await page.goto(`/app/pipelines/${z.org_a_funil_id}`);
  await expect(page.getByText(z.org_a_lead)).toBeVisible({ timeout: 30_000 });

  await page.goto("/app/settings/tenant");
  const zone = page.getByTestId("zona-de-perigo");
  await expect(zone).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("abrir-zona-de-perigo").click();

  const clear = page.getByTestId("apagar-de-vez");
  await expect(
    clear,
    "o botão destrutivo nasceu habilitado — um clique só bastaria para zerar a organização",
  ).toBeDisabled();

  const field = page.getByTestId("confirmar-nome-da-organizacao");
  await field.fill(`${z.org_a_nome} Ltda`);
  await expect(clear, "nome errado habilitou o botão").toBeDisabled();

  await field.fill(z.org_a_nome);
  await expect(clear).toBeEnabled({ timeout: 10_000 });
  await clear.click();

  await expect(page.getByText(/dados apagados/i)).toBeVisible({ timeout: 30_000 });

  await page.goto("/app/contacts");
  await expect(page.getByText(/nenhum contato ainda/i)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(z.org_a_contato)).toHaveCount(0);

  await page.goto(`/app/pipelines/${z.org_a_funil_id}`);
  await expect(page.getByRole("textbox", { name: `«${z.org_a_etapa}»` }).first()).toHaveValue(
    z.org_a_etapa,
    { timeout: 30_000 },
  );
  await expect(page.getByText(z.org_a_lead)).toHaveCount(0);

  await page.goto("/app/inbox");
  await switchTo(page, z.org_b_id);
  await page.goto("/app/contacts");
  await expect(
    page.getByText(z.org_b_contato),
    "o contato da organização VIZINHA sumiu — o DELETE atravessou o tenant",
  ).toBeVisible({ timeout: 30_000 });

  const after = await countEverything(z.org_a_id);
  const afterB = await countEverything(z.org_b_id);
  for (const table of TABLES) {
    expect(after[table], `${table} da organização A sobreviveu ao reset`).toBe(0);
    expect(afterB[table], `${table} da organização B foi apagada junto`).toBe(beforeB[table]);
  }

  const shared = await countEverything(creds.org_id);
  expect(
    shared.contacts,
    "os contatos da organização compartilhada do harness sumiram — o reset saiu do tenant",
  ).toBeGreaterThan(0);

  const db = databaseOfTeste();
  const { data: rows, error } = await db
    .from("api_audit_log")
    .select("action, organization_id, metadata")
    .eq("organization_id", z.org_a_id)
    .eq("action", "org.dados_operacionais_apagados")
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`ler audit: ${error.message}`);
  expect(rows?.length, "o reset não deixou linha em api_audit_log").toBe(1);
  const goal = rows![0]!.metadata as { counts?: Record<string, number> } | null;
  expect(goal?.counts?.contacts).toBe(before.contacts);
});

test("those who do not manage the organization do not reach the danger zone", async ({ page }) => {
  const creds = seed();
  const z = creds.zona_de_perigo!;

  const agent = creds.users.agent;
  if (!agent) throw new Error("`.e2e-creds.json` sem o usuário `agent`");
  await signIn(page, agent.email, creds.password);
  await page.goto("/app/settings/tenant");
  await expect(page.getByTestId("zona-de-perigo")).toHaveCount(0);
  await expect(page).toHaveURL(/\/403/, { timeout: 20_000 });

  await page.context().clearCookies();
  await signIn(page, z.usuario_email, creds.password);
  await page.goto("/app/inbox");
  await switchTo(page, creds.org_id);
  await page.goto("/app/settings/tenant");
  await expect(page.getByTestId("zona-de-perigo")).toHaveCount(0);
  await expect(page).toHaveURL(/\/403/, { timeout: 20_000 });
});
