import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { expect, test } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { moduloLigado } from "../../lib/instalacao/modulos";

import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";

const EVIDENCIA = path.join(process.cwd(), "evidence", "recursos-opcionais");
function evidencia(nome: string): string {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return path.join(EVIDENCIA, nome);
}

test.describe.configure({ timeout: 120_000 });

const db = createClient(
  credenciaisSupabaseDeTeste().url,
  credenciaisSupabaseDeTeste().serviceRole,
  { auth: { persistSession: false } },
);

async function esperarModuloNoBanco(ligado: boolean): Promise<void> {
  await expect.poll(async () => moduloLigado(db, "crm_b2b"), { timeout: 20_000 }).toBe(ligado);
}

test("admin da empresa acha os recursos opcionais e o Ajustar leva à tela certa", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  // Pela porta, como o usuário: o hub de Configurações.
  await page.goto("/app/settings");
  await page.getByRole("link", { name: /Recursos opcionais/ }).first().click();
  await expect(page).toHaveURL(/\/app\/settings\/recursos$/);

  await expect(page.getByRole("heading", { level: 1, name: "Optional features" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "This installation's modules" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your company's" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "In each agent" })).toBeVisible();

  const linha = page.locator('[data-recurso="conversa_fica_com_quem_atendeu"]');
  await expect(linha).toContainText("The conversation stays with whoever handled it");
  // O estado vem lido, não um placeholder: é um dos dois rótulos de chave da empresa.
  await expect(linha).toContainText(/Ligado|Desligado/);
  await page.screenshot({ path: evidencia("empresa.png"), fullPage: true });

  await linha.getByRole("link", { name: /Ajustar/ }).click();
  await expect(page).toHaveURL(/\/app\/settings\/atendimento$/);
  await expect(page.getByRole("heading", { level: 1, name: "Conversation distribution" })).toBeVisible();
});

test("dono do servidor vê a porta Recursos opcionais e os três blocos no Admin", async ({ page }) => {
  // O `e2e-dono` só é platform admin se um seed anterior o promoveu; sem esta
  // afirmação a spec mediria a ordem de execução em vez do produto.
  await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  await loginComoDono(page, lerCreds());

  await page.goto("/admin");
  await page.getByRole("link", { name: "Optional features" }).first().click();
  await expect(page).toHaveURL(/\/admin\/sistema$/);

  await expect(page.getByRole("heading", { level: 1, name: "Optional features" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Modules", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Behavior", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Depends on the server" })).toBeVisible();

  // Só leitura, com estado detectado — e nada que se pareça com valor de segredo.
  const email = page.locator('[data-recurso="email"]');
  await expect(email).toContainText(/Configurado|Não configurado/);
  await expect(page.locator('[data-recurso="graph_parceiro"]')).toBeVisible();
  await page.screenshot({ path: evidencia("admin.png"), fullPage: true });
});

test("liga um módulo, a tela diz onde ele aparece, e a porta está lá no CRM", async ({ page }) => {
  await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  await loginComoDono(page, lerCreds());

  const PORTA = "Companies";
  const chave = page.getByRole("switch", { name: "Companies and people (B2B sales)" });

  await test.step("a tela diz onde o módulo vai aparecer ANTES de ligar", async () => {
    await page.goto("/admin/sistema");
    await expect(chave).toBeVisible();
    const ligadoAntes = (await chave.getAttribute("aria-checked")) === "true";
    if (ligadoAntes) {
      await chave.click();
      await expect(chave).toHaveAttribute("aria-checked", "false");
    }
    await esperarModuloNoBanco(false);
    await expect(
      page.getByText(/^When turned on, appears in the menu under: CRM › See all in CRM › Companies/),
    ).toBeVisible();
    await page.screenshot({ path: evidencia("modulo-desligado-diz-onde.png"), fullPage: true });
  });

  await test.step("liga, e a frase passa a falar no presente", async () => {
    await chave.click();
    await expect(chave).toHaveAttribute("aria-checked", "true");
    await esperarModuloNoBanco(true);
    // `^` separa os dois estados: "Ao ligar, aparece…" CONTÉM "aparece no menu
    // em:", e sem a âncora o caso de ligado passaria com a frase de desligado.
    await expect(
      page.getByText(/^Appears in the menu under: CRM › See all in CRM › Companies/),
    ).toBeVisible();
    await page.screenshot({ path: evidencia("modulo-ligado-diz-onde.png"), fullPage: true });
  });

  await test.step("⭐ a porta ESTÁ no hub do CRM (\"Ver tudo em CRM\")", async () => {
    await page.goto("/app/crm");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 3, name: PORTA, exact: true }),
    ).toBeVisible();

    // E a rota abre de verdade — o gate do layout (`notFound()` com o módulo
    // desligado) não a está barrando.
    await page.goto("/app/companies");
    await expect(page).toHaveURL(/\/app\/companies$/);
    await page.screenshot({ path: evidencia("porta-no-menu-do-crm.png"), fullPage: true });
  });

  await test.step("desliga e a porta SAI — senão o verde era só a metade fácil", async () => {
    await page.goto("/admin/sistema");
    await expect(chave).toBeVisible();
    await chave.click();
    await expect(chave).toHaveAttribute("aria-checked", "false");
    await esperarModuloNoBanco(false);

    await page.goto("/app/crm");
    await expect(page.getByRole("heading", { level: 3, name: PORTA, exact: true })).toHaveCount(0);
  });
});
