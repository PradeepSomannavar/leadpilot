import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

let creds = lerCreds();
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");
mkdirSync(EVIDENCE, { recursive: true });

// A jornada é uma sequência: encolher e depois desfazer não são casos
// independentes, e rodar em paralelo os deixaria disputando a mesma organização.
test.describe.configure({ mode: "serial" });

const CONFIGURACOES = "/app/settings/tenant";

async function login(page: Page): Promise<void> {
  creds = await loginComoAdmin(page, creds);
}

const menuLateral = (page: Page) =>
  page.getByRole("navigation", { name: "Main navigation" });

async function itensDoMenu(page: Page): Promise<string[]> {
  await expect(menuLateral(page)).toBeVisible();
  return (await menuLateral(page).getByRole("link").allTextContents())
    .map((t) => t.trim())
    .filter(Boolean);
}

async function escolherPerfil(page: Page, perfil: "Full" | "Simplified"): Promise<void> {
  await page.goto(CONFIGURACOES);
  const cartao = page.getByText("Sidebar menu", { exact: true });
  await expect(cartao, "o card do menu lateral não apareceu em Configurações → Organização").toBeVisible();
  await page.getByLabel(/perfil de interface/i).selectOption({ label: perfil });
  await page.getByRole("button", { name: /aplicar interface/i }).click();
  // A confirmação é a do produto, não um sleep: sem ela, o reload abaixo pode
  // acontecer antes de a action gravar, e o teste mediria o estado anterior.
  await expect(page.getByText(/menu lateral da empresa salvo/i)).toBeVisible({ timeout: 15_000 });
}

test.afterAll(async ({ browser }) => {
  // Rede de segurança: se um caso falhar no meio, a organização não pode ficar
  // simplificada para as specs seguintes da mesma parte.
  const page = await browser.newPage();
  esperarARevelacaoNasCargas(page);
  try {
    await login(page);
    await escolherPerfil(page, "Full");
  } finally {
    await page.close();
  }
});

test("o menu da empresa encolhe pela tela — e a porta que desfaz continua lá", async ({ page }) => {
  await login(page);

  const antes = await itensDoMenu(page);
  expect(antes.length, "o menu nasceu vazio — a medição seguinte seria vacuidade").toBeGreaterThan(5);
  await page.screenshot({ path: `${EVIDENCE}/1359-1-menu-completo.png`, fullPage: true });

  // ── 2. A tela nova existe e é achável ──────────────────────────────────────
  await page.goto(CONFIGURACOES);
  await expect(page.getByText("Sidebar menu", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/1359-2-card-menu-lateral.png`, fullPage: true });

  // ── 3. Escolher menos áreas encolhe o menu de verdade ──────────────────────
  await escolherPerfil(page, "Simplified");
  await page.goto("/app/inbox");
  const depois = await itensDoMenu(page);
  expect(
    depois.length,
    `o menu não encolheu: ${antes.length} itens antes, ${depois.length} depois`,
  ).toBeLessThan(antes.length);
  await page.screenshot({ path: `${EVIDENCE}/1359-3-menu-simplificado.png`, fullPage: true });

  const portaDeVolta = page.getByRole("link", { name: /configurações/i }).last();
  await expect(
    portaDeVolta,
    "a empresa encolheu o menu e perdeu a porta que desfaz a escolha — trancada do lado de fora",
  ).toBeVisible();
  await portaDeVolta.click();
  await page.waitForURL(/\/app\/settings/);
  await page.getByRole("link", { name: /organização/i }).first().click();
  await page.waitForURL(new RegExp(CONFIGURACOES.replace(/\//g, "\\/")));
  await expect(
    page.getByText("Sidebar menu", { exact: true }),
    "chegou em Configurações → Organização e o card que desfaz a escolha não está lá",
  ).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/1359-4-porta-de-volta.png`, fullPage: true });

  // ── 5. E ela funciona: desfazer pela TELA devolve o menu ───────────────────
  await escolherPerfil(page, "Full");
  await page.goto("/app/inbox");
  const restaurado = await itensDoMenu(page);
  expect(
    restaurado.length,
    "desfazer pela tela não devolveu o menu ao que era",
  ).toBe(antes.length);
  await page.screenshot({ path: `${EVIDENCE}/1359-5-menu-restaurado.png`, fullPage: true });
});
