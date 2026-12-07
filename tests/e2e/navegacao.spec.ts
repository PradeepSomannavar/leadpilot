import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin, loginAsOwner } from "./helpers/login-admin";
import { assertTenantOnlyAdmin, assertServerOwner } from "./utils/precondicao";

let creds = readCredentials();
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");

mkdirSync(EVIDENCE, { recursive: true });

test.beforeAll(async () => {
  await assertTenantOnlyAdmin(creds.users.admin!.email);
});

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginAdmin(page: Page): Promise<void> {
  creds = await loginAsAdmin(page, creds);
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

async function expectWithoutOverflowHorizontal(page: Page, context: string): Promise<void> {
  const m = await page.evaluate(() => ({
    scrollWidth: document.body.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));

  expect(
    m.scrollWidth,
    `${context}: documentElement.scrollWidth (${m.scrollWidth}) não pode passar do clientWidth (${m.clientWidth})`,
  ).toBeLessThanOrEqual(m.clientWidth + 1);
}

test.describe.configure({ timeout: 120_000 });

test.describe("grouped navigation", () => {
  test("the sidebar has a hierarchy: groups in the order of use", async ({ page }) => {
    await loginAdmin(page);

    const titles = sidebar(page).getByRole("heading");
    await expect(titles).toHaveText([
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

  test("reaches the funnel stages through the CRM, without going through Settings", async ({ page }) => {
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

  test("and Products, which was removed from the menu, remains accessible through the same hub", async ({ page }) => {
    await loginAdmin(page);

    await expect(sidebar(page).getByRole("link", { name: "Products" })).toHaveCount(0);

    await sidebar(page).getByRole("link", { name: "See all in CRM" }).click();
    await page.waitForURL(/\/app\/crm$/);
    await page.getByRole("link", { name: /Produtos/ }).click();
    await page.waitForURL(/\/app\/products/);
  });

  test("and the list of funnels is the neighboring item, with its own name", async ({ page }) => {
    await loginAdmin(page);
    await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
    await page.waitForURL(/\/app\/kanban/);
    await expect(page.getByRole("heading", { name: "Pipelines", level: 1 })).toBeVisible();
  });

  test("arrives in Knowledge, which only existed behind the AI tabs", async ({ page }) => {
    await loginAdmin(page);

    await sidebar(page).getByRole("link", { name: "See all in AI" }).click();
    await page.waitForURL(/\/app\/ai$/);

    await expect(page.getByRole("heading", { name: "Set up the agent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Teach the agent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Monitor the agent" })).toBeVisible();

    await page.screenshot({ path: path.join(EVIDENCE, "nav-hub-ia.png"), fullPage: true });

    await page.getByRole("link", { name: /Conhecimento/ }).click();
    await page.waitForURL(/knowledge\/sources/);
  });

  test("access the official channel through the Channels group, not through Settings", async ({ page }) => {
    await loginAdmin(page);

    await sidebar(page).getByRole("link", { name: "Connections" }).click();
    await page.waitForURL(/\/app\/connections/);
    await expect(page.getByRole("tab", { name: /oficial/i })).toBeVisible();
  });

  test("⌘K finds the official channel by name, even without its own screen", async ({ page }) => {
    await loginAdmin(page);

    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("oficial");
    await expect(page.getByRole("option", { name: /Conexões/ })).toBeVisible();
  });

  test("⌘K opens, filters and navigates", async ({ page }) => {
    await loginAdmin(page);

    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("combobox");
    await expect(search).toBeVisible();

    await search.fill("conhec");
    await expect(page.getByRole("option", { name: /Conhecimento/ })).toBeVisible();

    await page.screenshot({ path: path.join(EVIDENCE, "nav-command-palette.png") });

    await page.keyboard.press("Enter");
    await page.waitForURL(/knowledge\/sources/);
  });

  test("no group is outside the fold, and at 900px the menu does not scroll", async ({ page }) => {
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

    test("at 390px, the sidebar becomes a drawer and does not create horizontal overflow", async ({ page }) => {
      await loginAdmin(page);

      await expect(sidebar(page), "o sidebar desktop fica fora da árvore acessível no mobile").toHaveCount(0);
      await expectWithoutOverflowHorizontal(page, "shell mobile após login");

      await page.getByRole("button", { name: "Open navigation" }).click();
      await expect(sidebar(page)).toBeVisible();
      await expectWithoutOverflowHorizontal(page, "shell mobile com drawer aberto");
      await page.screenshot({
        path: path.join(EVIDENCE, "nav-mobile-390-drawer-aberta.png"),
        fullPage: true,
      });

      await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
      await page.waitForURL(/\/app\/kanban/);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expectWithoutOverflowHorizontal(page, "shell mobile após navegar pelo drawer");

      await page.screenshot({
        path: path.join(EVIDENCE, "nav-mobile-390-sem-overflow.png"),
        fullPage: true,
      });
    });
  });

  test("Settings are fixed to the footer, outside the scrolling area", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 768 });
    await loginAdmin(page);

    const config = page.getByRole("link", { name: "Settings" });
    await expect(config).toBeVisible();

    const insideOfNav = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
      const link = [...document.querySelectorAll("a")].find(
        (a) => a.textContent?.trim() === "Settings",
      );
      return nav.contains(link!);
    });
    expect(insideOfNav, "Configurações não pode depender de scroll para aparecer").toBe(false);
  });

  test("an agent does not see the header of a group that the permission has emptied", async ({ page }) => {
    await login(page, creds.users.agent!.email);

    await expect(sidebar(page).getByRole("heading", { name: "Channels" })).toHaveCount(0);
    await expect(sidebar(page).getByRole("heading", { name: "Support" })).toBeVisible();
  });

  test("the team loaded in Inbox remains readable in Finance and Billing without reloading", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const credentialsOfOwner = readCredentials();
    await assertServerOwner(credentialsOfOwner.users.dono!.email);
    await loginAsOwner(page, credentialsOfOwner);
    await page.goto("/admin/modulos");
    const mod = page.getByTestId("modulo-financeiro");
    await expect(mod).toBeVisible();
    const install = page.getByTestId("instalar-financeiro");
    if (await install.isVisible()) await install.click();
    await expect(mod.getByText("Installed", { exact: true })).toBeVisible({ timeout: 30_000 });

    await loginAdmin(page);
    const teamReceived = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/team/assignable" && r.request().method() === "GET",
    );
    await page.goto("/app/inbox");
    await page.getByRole("tab", { name: /^Todas/ }).click();
    await expect(page.getByLabel("Filter by agent")).toBeVisible();
    const response = await teamReceived;
    expect(response.ok()).toBe(true);
    const { data: team } = (await response.json()) as {
      data: Array<{ user_id: string; full_name: string | null }>;
    };
    expect(Array.isArray(team)).toBe(true);
    const person = team.find((m) => m.full_name === "E2E Admin");
    expect(person, "o seed canônico precisa oferecer o admin na equipe real").toBeDefined();
    const startOfDocument = await page.evaluate(() => performance.timeOrigin);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await page.locator('a[href="/app/settings/tenant/financeiro"]').click();
    await expect(page).toHaveURL(/\/app\/settings\/tenant\/financeiro$/);
    await expect(page.getByRole("heading", { name: "Commission", exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Person").locator(`option[value="${person!.user_id}"]`),
    ).toHaveText("E2E Admin");
    await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(startOfDocument);
    await page.screenshot({
      path: path.join("evidence", "financeiro-cache", "nav-inbox-financeiro-equipe.png"),
      fullPage: true,
    });

    await sidebar(page).getByRole("link", { name: "See all in Analytics", exact: true }).click();
    await expect(page).toHaveURL(/\/app\/analise$/);
    const reportReceived = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/v1/reports/financeiro" &&
        r.request().method() === "GET",
    );
    await page.locator('a[href="/app/faturamento"]').click();
    await expect(page).toHaveURL(/\/app\/faturamento$/);
    const report = await reportReceived;
    expect(report.ok()).toBe(true);
    const { data: totals } = (await report.json()) as {
      data: { por_profissional: Array<{ attendant_user_id: string | null }> };
    };
    await expect(
      page.getByRole("heading", { name: "Commission by person", exact: true }),
    ).toBeVisible();
    for (const row of totals.por_profissional) {
      const name = team.find((m) => m.user_id === row.attendant_user_id)?.full_name;
      if (name)
        await expect(page.getByRole("cell", { name: name, exact: true }).first()).toBeVisible();
    }
    await expect(page.getByText("Something went wrong", { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(startOfDocument);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: path.join("evidence", "financeiro-cache", "nav-inbox-faturamento-equipe.png"),
      fullPage: true,
    });
  });
});
