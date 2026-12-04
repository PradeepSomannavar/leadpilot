import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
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
  return c;
}

const creds = loadCreds();
const NAME = `Blueprint E2E ${Date.now()}`;

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

async function importValue(page: Page, file: string): Promise<void> {
  await page.getByTestId("importar-funis").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Pipelines file (.json)").setInputFiles(file);
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog.getByTestId("importar-funis-resultado")).toBeVisible();
}

test("export, apply and reapply the funnel blueprint without duplicating", async ({ page }, info) => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await login(page, creds.users.manager!.email);
  await page.goto("/app/settings/tenant/pipelines");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("exportar-funis").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^funis-\d{4}-\d{2}-\d{2}\.json$/);
  const exported = JSON.parse(fs.readFileSync((await download.path())!, "utf8")) as {
    tipo: string;
    itens: Array<{ nome: string; etapas: unknown[] }>;
  };
  expect(exported.tipo).toBe("funis");
  expect(exported.itens.length).toBeGreaterThan(0);
  expect(exported.itens[0]!.etapas.length).toBeGreaterThan(0);

  const file = info.outputPath("funis.json");
  fs.writeFileSync(
    file,
    JSON.stringify({ ...exported, itens: [{ ...exported.itens[0]!, nome: NAME }] }),
  );

  await importValue(page, file);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Funis criados: 1.")).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "blueprint-funis-01-aplicado.png") });
  await dialog
    .getByTestId("importar-funis-resultado")
    .getByRole("button", { name: "Close", exact: true })
    .click();

  const header = page.getByRole("button", { name: NAME, exact: true });
  await expect(header).toBeVisible();
  const id = (await header.getAttribute("data-testid"))!.replace(/^abrir-funil-/, "");

  try {
    await importValue(page, file);
    await expect(dialog.getByText("Funis criados: 0.")).toBeVisible();
    await expect(
      dialog.getByText("Já estavam aqui, com as mesmas etapas, e ficaram como estavam: 1."),
    ).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "blueprint-funis-02-reaplicado.png") });
    await dialog
      .getByTestId("importar-funis-resultado")
      .getByRole("button", { name: "Close", exact: true })
      .click();

    await page.reload();
    await expect(page.getByRole("button", { name: new RegExp(`^${NAME}`) })).toHaveCount(1);
  } finally {
    const res = await page.request.delete(`/api/v1/pipelines/${id}`);
    expect(res.ok()).toBe(true);
  }
});
