import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { afirmarAdminDeTenantPuro, afirmarDonoDoServidor } from "./utils/precondicao";

let creds = lerCreds();
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");

mkdirSync(EVIDENCE, { recursive: true });

test.beforeAll(async () => {
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginAdmin(page: Page): Promise<void> {
  creds = await loginComoAdmin(page, creds);
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

async function expectSemOverflowHorizontal(page: Page, contexto: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.body.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  expect(
    m.scrollWidth,
    `${contexto}: documentElement.scrollWidth (${m.scrollWidth}) não pode passar do clientWidth (${m.clientWidth})`,
  ).toBeLessThanOrEqual(m.clientWidth + 1);
}

test.describe.configure({ timeout: 120_000 });

test.describe("navegação agrupada", () => {
  test("o sidebar tem hierarquia: grupos na ordem de uso", async ({ page }) => {
    await loginAdmin(page);

    // Organização não aparece como título aqui: seu hub (Configurações) vive no
    // rodapé fixo — ver o teste de dobra abaixo.
    const titulos = sidebar(page).getByRole("heading");
    await expect(titulos).toHaveText([
      "Support",
      "CRM",
      "AI agent",
      "Channels",
      "Analytics",
    ]);

    await page.screenshot({
      path: path.join(EVIDENCE, "nav-sidebar-agrupado.png"),
      fullPage: true,
    });
  });

  test("chega nas Etapas do funil pelo CRM, sem passar por Configurações", async ({ page }) => {
    await loginAdmin(page);

    await sidebar(page).getByRole("link", { name: "See all in CRM" }).click();
    await page.waitForURL(/\/app\/crm$/);
    await expect(page.getByRole("heading", { name: "The day-to-day of selling" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Prepare the sale" })).toBeVisible();

    await page.screenshot({ path: path.join(EVIDENCE, "nav-hub-crm.png"), fullPage: true });

    await page.getByRole("link", { name: /Etapas do funil/ }).click();
    await page.waitForURL(/settings\/tenant\/pipelines/);
    await expect(page.getByRole("heading", { name: "Pipeline stages", level: 1 })).toBeVisible();
  });

  test("e Produtos, que saiu do menu, continua alcançável pelo mesmo hub", async ({ page }) => {
    await loginAdmin(page);

    await expect(sidebar(page).getByRole("link", { name: "Products" })).toHaveCount(0);

    await sidebar(page).getByRole("link", { name: "See all in CRM" }).click();
    await page.waitForURL(/\/app\/crm$/);
    await page.getByRole("link", { name: /Produtos/ }).click();
    await page.waitForURL(/\/app\/products/);
  });

  test("e a lista de funis é o item vizinho, com nome próprio", async ({ page }) => {
    await loginAdmin(page);
    await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
    await page.waitForURL(/\/app\/kanban/);
    await expect(page.getByRole("heading", { name: "Pipelines", level: 1 })).toBeVisible();
  });

  test("chega em Conhecimento, que só existia atrás das abas de IA", async ({ page }) => {
    await loginAdmin(page);

    await sidebar(page).getByRole("link", { name: "See all in AI" }).click();
    await page.waitForURL(/\/app\/ai$/);

    // O hub organiza por jornada, não numa grade solta.
    await expect(page.getByRole("heading", { name: "Set up the agent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Teach the agent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Monitor the agent" })).toBeVisible();

    await page.screenshot({ path: path.join(EVIDENCE, "nav-hub-ia.png"), fullPage: true });

    await page.getByRole("link", { name: /Conhecimento/ }).click();
    await page.waitForURL(/knowledge\/sources/);
  });

  test("chega ao canal oficial pelo grupo Canais, não por Configurações", async ({ page }) => {
    await loginAdmin(page);

    await sidebar(page).getByRole("link", { name: "Connections" }).click();
    await page.waitForURL(/\/app\/connections/);
    await expect(page.getByRole("tab", { name: /oficial/i })).toBeVisible();
  });

  test("o ⌘K acha o canal oficial por nome, mesmo sem tela própria", async ({ page }) => {
    await loginAdmin(page);

    // Ninguém procura por "Conexões" quando quer o número oficial da Meta —
    // procura por "oficial". A busca varre a descrição além do rótulo.
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("oficial");
    await expect(page.getByRole("option", { name: /Conexões/ })).toBeVisible();
  });

  test("⌘K abre, filtra e navega", async ({ page }) => {
    await loginAdmin(page);

    await page.keyboard.press("ControlOrMeta+k");
    const busca = page.getByRole("combobox");
    await expect(busca).toBeVisible();

    await busca.fill("conhec");
    await expect(page.getByRole("option", { name: /Conhecimento/ })).toBeVisible();

    await page.screenshot({ path: path.join(EVIDENCE, "nav-command-palette.png") });

    await page.keyboard.press("Enter");
    await page.waitForURL(/knowledge\/sources/);
  });

  test("nenhum grupo fica fora da dobra, e em 900px o menu não rola", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAdmin(page);

    const m = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
      const r = nav.getBoundingClientRect();
      return {
        rola: nav.scrollHeight > Math.round(r.height) + 1,
        titulosFora: [...nav.querySelectorAll("h2")].filter(
          (h) => h.getBoundingClientRect().bottom > r.bottom,
        ).length,
      };
    });

    expect(m.titulosFora, "grupo inteiro invisível é o problema que viemos resolver").toBe(0);
    expect(m.rola, "em 900px o menu inteiro tem de caber sem scroll").toBe(false);
  });

  test.describe("mobile", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("em 390px, o sidebar vira gaveta e não cria overflow horizontal", async ({ page }) => {
      await loginAdmin(page);

      await expect(sidebar(page), "o sidebar desktop fica fora da árvore acessível no mobile").toHaveCount(0);
      await expectSemOverflowHorizontal(page, "shell mobile após login");

      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(sidebar(page)).toBeVisible();
      await expectSemOverflowHorizontal(page, "shell mobile com drawer aberto");
      await page.screenshot({
        path: path.join(EVIDENCE, "nav-mobile-390-drawer-aberta.png"),
        fullPage: true,
      });

      await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
      await page.waitForURL(/\/app\/kanban/);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectSemOverflowHorizontal(page, "shell mobile após navegar pelo drawer");

      await page.screenshot({
        path: path.join(EVIDENCE, "nav-mobile-390-sem-overflow.png"),
        fullPage: true,
      });
    });
  });

  test("Configurações fica fixo no rodapé, fora da área que rola", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 768 });
    await loginAdmin(page);

    const config = page.getByRole("link", { name: "Settings" });
    await expect(config).toBeVisible();

    const dentroDaNav = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
      const link = [...document.querySelectorAll("a")].find(
        (a) => a.textContent?.trim() === "Settings",
      );
      return nav.contains(link!);
    });
    expect(dentroDaNav, "Configurações não pode depender de scroll para aparecer").toBe(false);
  });

  test("um agent não vê o cabeçalho de um grupo que a permissão esvaziou", async ({ page }) => {
    await login(page, creds.users.agent!.email);

    // CANAIS é todo manager+/admin: o título não pode sobrar sozinho.
    await expect(sidebar(page).getByRole("heading", { name: "Channels" })).toHaveCount(0);
    await expect(sidebar(page).getByRole("heading", { name: "Support" })).toBeVisible();
  });

  test("a equipe carregada no Inbox continua legível em Financeiro e Faturamento sem recarregar", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const credenciaisDoDono = lerCreds();
    await afirmarDonoDoServidor(credenciaisDoDono.users.dono!.email);
    await loginComoDono(page, credenciaisDoDono);
    await page.goto("/admin/modulos");
    const modulo = page.getByTestId("modulo-financeiro");
    await expect(modulo).toBeVisible();
    const instalar = page.getByTestId("instalar-financeiro");
    if (await instalar.isVisible()) await instalar.click();
    await expect(modulo.getByText("Installed", { exact: true })).toBeVisible({ timeout: 30_000 });

    // A jornada medida é de administrador de tenant, com autenticação real.
    // Depois do Inbox só há cliques em Link, mantendo o QueryClient da casca.
    await loginAdmin(page);
    const equipeRecebida = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/team/assignable" && r.request().method() === "GET",
    );
    await page.goto("/app/inbox");
    await page.getByRole("tab", { name: /^Todas/ }).click();
    await expect(page.getByLabel("Filter by agent")).toBeVisible();
    const resposta = await equipeRecebida;
    expect(resposta.ok()).toBe(true);
    const { data: equipe } = (await resposta.json()) as {
      data: Array<{ user_id: string; full_name: string | null }>;
    };
    expect(Array.isArray(equipe)).toBe(true);
    const pessoa = equipe.find((m) => m.full_name === "E2E Admin");
    expect(pessoa, "o seed canônico precisa oferecer o admin na equipe real").toBeDefined();
    const inicioDoDocumento = await page.evaluate(() => performance.timeOrigin);
    const erros: string[] = [];
    page.on("pageerror", (erro) => erros.push(erro.message));

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await page.locator('a[href="/app/settings/tenant/financeiro"]').click();
    await expect(page).toHaveURL(/\/app\/settings\/tenant\/financeiro$/);
    await expect(page.getByRole("heading", { name: "Commission", exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Person").locator(`option[value="${pessoa!.user_id}"]`),
    ).toHaveText("E2E Admin");
    await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(inicioDoDocumento);
    await page.screenshot({
      path: path.join("evidence", "financeiro-cache", "nav-inbox-financeiro-equipe.png"),
      fullPage: true,
    });

    await sidebar(page).getByRole("link", { name: "See all in Analytics", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/analise$/);
    const relatorioRecebido = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/reports/financeiro" &&
        r.request().method() === "GET",
    );
    await page.locator('a[href="/app/faturamento"]').click();
    await expect(page).toHaveURL(/\/app\/faturamento$/);
    const relatorio = await relatorioRecebido;
    expect(relatorio.ok()).toBe(true);
    const { data: totais } = (await relatorio.json()) as {
      data: { por_profissional: Array<{ attendant_user_id: string | null }> };
    };
    await expect(
      page.getByRole("heading", { name: "Commission by person", exact: true }),
    ).toBeVisible();
    // O período pode estar vazio. Nomes de responsáveis só são comprovados
    // aqui quando o relatório real tem essa linha; o unitário cobre os demais.
    for (const linha of totais.por_profissional) {
      const nome = equipe.find((m) => m.user_id === linha.attendant_user_id)?.full_name;
      if (nome)
        await expect(page.getByRole("cell", { name: nome, exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(inicioDoDocumento);
    expect(erros).toEqual([]);
    await page.screenshot({
      path: path.join("evidence", "financeiro-cache", "nav-inbox-faturamento-equipe.png"),
      fullPage: true,
    });
  });
});
