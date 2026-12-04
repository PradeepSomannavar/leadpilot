import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  const needs = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needs()) execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function marked(page: Page, name: string, value: string): Promise<boolean> {
  return (
    (await page.getByTestId(`opcao-${name}-${value}`).getAttribute("data-marcada")) === "sim"
  );
}

test.describe("service distribution — the screen that connects rotation and visibility", () => {
  test.describe.configure({ timeout: 120_000 });

  test.afterAll(async ({ browser }) => {
    const page = await browser.newPage();
    esperarARevelacaoNasCargas(page);
    await login(page, creds.users.manager!.email);
    await page.request.patch("/api/v1/settings/routing", {
      data: { mode: "manual", max_retries: 5, backoff_seconds: 60, visibility_mode: "own_and_unassigned" },
    });
    await page.close();
  });

  test("manager turns on rotation and constraint across the screen, and the state survives reload", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email);

    await page.goto("/app/settings");
    const port = page.getByRole("link", { name: /Distribuição de atendimento/i });
    await expect(port).toBeVisible();
    await port.click();
    await page.waitForURL(/\/app\/settings\/atendimento/);

    await expect(
      page.getByRole("heading", { name: "Conversation distribution" }),
    ).toBeVisible();

    expect(await marked(page, "modo", "manual")).toBe(true);

    await expect(page.locator("#max_retries")).toHaveCount(0);
    await page.getByTestId("opcao-modo-round_robin").click();
    await expect(page.locator("#max_retries")).toBeVisible();

    await page.getByTestId("opcao-visibilidade-own").click();
    expect(await marked(page, "visibilidade", "own")).toBe(true);

    await page.getByRole("button", { name: /^Salvar$/ }).click();
    await expect(page.getByText(/Distribuição de atendimento salva/i)).toBeVisible();

    await page.reload();
    expect(await marked(page, "modo", "round_robin")).toBe(true);
    expect(await marked(page, "visibilidade", "own")).toBe(true);
    await expect(page.locator("#max_retries")).toBeVisible();

    const res = await page.request.get("/api/v1/settings/routing");
    expect(res.status()).toBe(200);
    const { data: date } = (await res.json()) as {
      data: { mode: string; visibility_mode: string };
    };
    expect(date.mode).toBe("round_robin");
    expect(date.visibility_mode).toBe("own");
  });

  test("the combination that kills the operation is warned before saving", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/settings/atendimento");

    await page.getByTestId("opcao-modo-manual").click();
    await page.getByTestId("opcao-visibilidade-own").click();
    await expect(page.getByTestId("aviso-combinacao-morta")).toBeVisible();

    await page.getByTestId("opcao-modo-round_robin").click();
    await expect(page.getByTestId("aviso-combinacao-morta")).toHaveCount(0);
  });

  test("attendant cannot open the screen and cannot record via the API", async ({ page }) => {
    await login(page, creds.users.agent!.email);

    await page.goto("/app/settings/atendimento");
    await expect(page.getByTestId("form-atendimento")).toHaveCount(0);

    const res = await page.request.patch("/api/v1/settings/routing", {
      data: { mode: "round_robin", max_retries: 5, backoff_seconds: 60, visibility_mode: "all" },
    });
    expect(res.status()).toBe(403);
  });
});
