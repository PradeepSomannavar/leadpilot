import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { expect, test } from "./helpers/test";
import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { isModuleEnabled } from "../../lib/installation/modulos";

import { readCredentials, loginAsAdmin, loginAsOwner } from "./helpers/login-admin";
import { assertServerOwner } from "./utils/precondicao";

const EVIDENCE = path.join(process.cwd(), "evidence", "recursos-opcionais");
function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

test.describe.configure({ timeout: 120_000 });

const db = createClient(
  testSupabaseCredentials().url,
  testSupabaseCredentials().serviceRole,
  { auth: { persistSession: false } },
);

async function waitModuleInDatabase(enabled: boolean): Promise<void> {
  await expect.poll(async () => isModuleEnabled(db, "crm_b2b"), { timeout: 20_000 }).toBe(enabled);
}

test("Company admin finds the features optional and Adjust takes them to the right screen", async ({ page }) => {
  await loginAsAdmin(page, readCredentials());

  await page.goto("/app/settings");
  await page.getByRole("link", { name: /Recursos opcionais/ }).first().click();
  await expect(page).toHaveURL(/\/app\/settings\/recursos$/);

  await expect(page.getByRole("heading", { level: 1, name: "Optional features" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This installation's modules" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your company's" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In each agent" })).toBeVisible();

  const row = page.locator('[data-recurso="conversa_fica_com_quem_atendeu"]');
  await expect(row).toContainText("The conversation stays with whoever handled it");
  await expect(row).toContainText(/Ligado|Desligado/);
  await page.screenshot({ path: evidence("empresa.png"), fullPage: true });

  await row.getByRole("link", { name: /Ajustar/ }).click();
  await expect(page).toHaveURL(/\/app\/settings\/atendimento$/);
  await expect(page.getByRole("heading", { level: 1, name: "Conversation distribution" })).toBeVisible();
});

test("Server owner sees the Optional Resources port and the three blocks in Admin", async ({ page }) => {
  await assertServerOwner(readCredentials().users.dono!.email);
  await loginAsOwner(page, readCredentials());

  await page.goto("/admin");
  await page.getByRole("link", { name: "Optional features" }).first().click();
  await expect(page).toHaveURL(/\/admin\/sistema$/);

  await expect(page.getByRole("heading", { level: 1, name: "Optional features" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Modules", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Behavior", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Depends on the server" })).toBeVisible();

  const email = page.locator('[data-recurso="email"]');
  await expect(email).toContainText(/Configurado|Não configurado/);
  await expect(page.locator('[data-recurso="graph_parceiro"]')).toBeVisible();
  await page.screenshot({ path: evidence("admin.png"), fullPage: true });
});

test("connect a module, the screen tells you where it appears, and the port is there in the CRM", async ({ page }) => {
  await assertServerOwner(readCredentials().users.dono!.email);
  await loginAsOwner(page, readCredentials());

  const PORT = "Companies";
  const key = page.getByRole("switch", { name: "Companies and people (B2B sales)" });

  await test.step("the screen tells you where the module will appear BEFORE turning on", async () => {
    await page.goto("/admin/sistema");
    await expect(key).toBeVisible();
    const enabledBefore = (await key.getAttribute("aria-checked")) === "true";
    if (enabledBefore) {
      await key.click();
      await expect(key).toHaveAttribute("aria-checked", "false");
    }
    await waitModuleInDatabase(false);
    await expect(
      page.getByText(/^When turned on, appears in the menu under: CRM › See all in CRM › Companies/),
    ).toBeVisible();
    await page.screenshot({ path: evidence("modulo-desligado-diz-onde.png"), fullPage: true });
  });

  await test.step("turns on, and the sentence starts speaking in the present tense", async () => {
    await key.click();
    await expect(key).toHaveAttribute("aria-checked", "true");
    await waitModuleInDatabase(true);
    await expect(
      page.getByText(/^Appears in the menu under: CRM › See all in CRM › Companies/),
    ).toBeVisible();
    await page.screenshot({ path: evidence("modulo-ligado-diz-onde.png"), fullPage: true });
  });

  await test.step("⭐ the door IS in the CRM hub (\"See all in CRM\")", async () => {
    await page.goto("/app/crm");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 3, name: PORT, exact: true }),
    ).toBeVisible();

    await page.goto("/app/companies");
    await expect(page).toHaveURL(/\/app\/companies$/);
    await page.screenshot({ path: evidence("porta-no-menu-do-crm.png"), fullPage: true });
  });

  await test.step("turns off and the door LEAVES — otherwise the green was only half as easy", async () => {
    await page.goto("/admin/sistema");
    await expect(key).toBeVisible();
    await key.click();
    await expect(key).toHaveAttribute("aria-checked", "false");
    await waitModuleInDatabase(false);

    await page.goto("/app/crm");
    await expect(page.getByRole("heading", { level: 3, name: PORT, exact: true })).toHaveCount(0);
  });
});
