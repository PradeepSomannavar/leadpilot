import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
  funis?: { segunda_org_id: string };
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.users?.manager) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  if (!c.funis?.segunda_org_id) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-pipelines.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

const creds = loadCreds();
const NAME = `Clinica E2E ${Date.now()}`;
const RENAMED = `${NAME} renomeado`;

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

function rowOfPipeline(page: Page, name: string) {
  return page.locator('li[data-testid^="funil-"]').filter({ hasText: name });
}

async function idOfPipeline(page: Page, name: string): Promise<string> {
  const testid = await rowOfPipeline(page, name).getAttribute("data-testid");
  if (!testid) throw new Error(`funil «${name}» não está na lista`);
  return testid.replace(/^funil-/, "");
}

test.describe("funnel management", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/kanban");
    await expect(page.getByRole("heading", { name: "Pipelines" })).toBeVisible();
  });

  test("the list only shows the active organization, even with the same funnel in another", async ({
    page,
  }) => {
    await expect(page.getByText("Orders", { exact: true })).toHaveCount(1);
  });

  test("create funnel with columns, edit, and refusals appear explained", async ({ page }) => {
    await page.getByTestId("novo-funil").click();
    await page.getByTestId("nome-do-novo-funil").fill(NAME);
    await page.getByTestId("confirmar-novo-funil").click();
    await expect(rowOfPipeline(page, NAME)).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "funis-01-criado.png"), fullPage: true });

    await rowOfPipeline(page, NAME).getByRole("link").click();
    await page.waitForURL(/\/app\/pipelines\//);
    for (const column of ["New", "In progress", "Won", "Lost"]) {
      const name = page.getByRole("textbox", { name: `«${column}»` }).first();
      await expect(name).toHaveValue(column);
      await expect(name).toBeVisible();
    }
    await page.screenshot({ path: path.join(EVIDENCE, "funis-02-quadro-novo.png"), fullPage: true });

    await page.goto("/app/kanban");

    const id = await idOfPipeline(page, NAME);
    await page.getByTestId(`renomear-${id}`).click();
    await page.getByTestId(`nome-${id}`).fill(RENAMED);
    await page.getByTestId(`salvar-nome-${id}`).click();
    await expect(rowOfPipeline(page, RENAMED)).toBeVisible();

    await page.getByTestId(`subir-${id}`).click();
    await expect(page.locator('li[data-testid^="funil-"]').first()).toContainText(RENAMED);

    await page.getByTestId(`padrao-${id}`).click();
    await expect(rowOfPipeline(page, RENAMED).getByText("Default")).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "funis-03-padrao.png"), fullPage: true });

    await page.getByTestId(`arquivar-${id}`).click();
    await page.getByTestId(`arquivar-confirmar-${id}`).click();
    await expect(page.getByTestId(`arquivar-erro-${id}`)).toContainText(/padrão/i);
    await page.screenshot({
      path: path.join(EVIDENCE, "funis-04-recusa-padrao.png"),
      fullPage: true,
    });

    const idOrders = await idOfPipeline(page, "Orders");
    await page.getByTestId(`padrao-${idOrders}`).click();
    await expect(rowOfPipeline(page, "Orders").getByText("Default")).toBeVisible();

    await page.getByTestId(`arquivar-${id}`).click();
    await page.getByTestId(`arquivar-confirmar-${id}`).click();
    await expect(rowOfPipeline(page, RENAMED)).toHaveCount(0);

    await page.getByTestId(`arquivar-${idOrders}`).click();
    await page.getByTestId(`arquivar-confirmar-${idOrders}`).click();
    await expect(page.getByTestId(`arquivar-erro-${idOrders}`)).toContainText(/único/i);
    await page.screenshot({
      path: path.join(EVIDENCE, "funis-05-recusa-ultimo.png"),
      fullPage: true,
    });
  });

});

test("those who cannot manage see the list without writing controls", async ({ page }) => {
  await login(page, creds.users.agent!.email);
  await page.goto("/app/kanban");
  await expect(page.getByRole("heading", { name: "Pipelines" })).toBeVisible();
  await expect(page.getByText("Orders", { exact: true })).toHaveCount(1);
  await expect(page.getByTestId("novo-funil")).toHaveCount(0);
  await expect(page.locator('[data-testid^="arquivar-"]')).toHaveCount(0);
});
