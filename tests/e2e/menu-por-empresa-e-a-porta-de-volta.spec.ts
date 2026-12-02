import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

let creds = lerCreds();
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");
mkdirSync(EVIDENCE, { recursive: true });

test.describe.configure({ mode: "serial" });

const CONFIGURATIONS = "/app/settings/tenant";

async function login(page: Page): Promise<void> {
  creds = await loginComoAdmin(page, creds);
}

const menuSide = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" });

async function itemsOfMenu(page: Page): Promise<string[]> {
  await expect(menuSide(page)).toBeVisible();
  return (await menuSide(page).getByRole("link").allTextContents())
    .map((t) => t.trim())
    .filter(Boolean);
}

async function choosePerfil(page: Page, perfil: "Full" | "Simplified"): Promise<void> {
  await page.goto(CONFIGURATIONS);
  const card = page.getByText("Sidebar menu", { exact: true });
  await expect(card, "o card do menu lateral não apareceu em Configurações → Organização").toBeVisible();
  await page.getByLabel(/perfil de interface/i).selectOption({ label: perfil });
  await page.getByRole("button", { name: /aplicar interface/i }).click();
  await expect(page.getByText(/menu lateral da empresa salvo/i)).toBeVisible({ timeout: 15_000 });
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  esperarARevelacaoNasCargas(page);
  try {
    await login(page);
    await choosePerfil(page, "Full");
  } finally {
    await page.close();
  }
});

test("the company menu shrinks across the screen — and the undoing door is still there", async ({ page }) => {
  await login(page);

  const before = await itemsOfMenu(page);
  expect(before.length, "o menu nasceu vazio — a medição seguinte seria vacuidade").toBeGreaterThan(5);
  await page.screenshot({ path: `${EVIDENCE}/1359-1-menu-completo.png`, fullPage: true });

  await page.goto(CONFIGURATIONS);
  await expect(page.getByText("Sidebar menu", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/1359-2-card-menu-lateral.png`, fullPage: true });

  await choosePerfil(page, "Simplified");
  await page.goto("/app/inbox");
  const after = await itemsOfMenu(page);
  expect(
    after.length,
    `o menu não encolheu: ${before.length} itens antes, ${after.length} depois`,
  ).toBeLessThan(before.length);
  await page.screenshot({ path: `${EVIDENCE}/1359-3-menu-simplificado.png`, fullPage: true });

  const portOfReturns = page.getByRole("link", { name: /configurações/i }).last();
  await expect(
    portOfReturns,
    "a empresa encolheu o menu e perdeu a porta que desfaz a escolha — trancada do lado de fora",
  ).toBeVisible();
  await portOfReturns.click();
  await page.waitForURL(/\/app\/settings/);
  await page.getByRole("link", { name: /organização/i }).first().click();
  await page.waitForURL(new RegExp(CONFIGURATIONS.replace(/\//g, "\\/")));
  await expect(
    page.getByText("Sidebar menu", { exact: true }),
    "chegou em Configurações → Organização e o card que desfaz a escolha não está lá",
  ).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/1359-4-porta-de-volta.png`, fullPage: true });

  await choosePerfil(page, "Full");
  await page.goto("/app/inbox");
  const restaurado = await itemsOfMenu(page);
  expect(
    restaurado.length,
    "desfazer pela tela não devolveu o menu ao que era",
  ).toBe(before.length);
  await page.screenshot({ path: `${EVIDENCE}/1359-5-menu-restaurado.png`, fullPage: true });
});
