import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  org_id: string;
  password: string;
  users: Record<string, { email: string }>;
}

function readCreds(): Creds {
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

const creds = readCreds();

const suffix = `${process.pid}`.slice(-6);
const NAME = `Contato Pessoal ${suffix}`;

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

async function createContact(page: Page): Promise<string> {
  const created = await page.request.post("/api/v1/contacts", {
    data: { display_name: NAME, source: "manual" },
  });
  expect(created.status(), "não deu para criar o contato de teste").toBe(201);
  const body = (await created.json()) as { data: { contact: { id: string } } };
  return body.data.contact.id;
}

test("Mark some from the list, Personal finds with seal, unmark returns without seal", async ({ page }) => {
  await login(page);
  const contactId = await createContact(page);

  await page.goto("/app/contacts");
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });

  await page.goto(`/app/contacts/${contactId}`);
  await expect(page.getByTestId("marcar-pessoal")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("marcar-pessoal").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Mark this contact as personal?")).toBeVisible();
  await dialog.getByRole("button", { name: "Mark as personal" }).click();
  await expect(page.getByTestId("desmarcar-pessoal")).toBeVisible({ timeout: 20_000 });

  const padrao = await page.request.get("/api/v1/contacts?limit=100");
  expect(padrao.status()).toBe(200);
  const listPadrao = (await padrao.json()) as { data: Array<{ id: string }> };
  expect(listPadrao.data.map((c) => c.id)).not.toContain(contactId);
  const onlyPessoais = await page.request.get("/api/v1/contacts?limit=100&pessoais=true");
  expect(onlyPessoais.status()).toBe(200);
  const listPersonal = (await onlyPessoais.json()) as { data: Array<{ id: string }> };
  expect(listPersonal.data.map((c) => c.id)).toContain(contactId);

  await page.goto("/app/contacts");
  await expect(page.getByText(NAME)).toHaveCount(0, { timeout: 20_000 });

  await page.getByTestId("filtro-pessoais").click();
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Personal", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: "evidence/spec-21/contato-pessoal-filtro-com-selo.png", fullPage: true });

  await page.getByText(NAME).first().click();
  await page.waitForURL(/\/app\/contacts\//, { timeout: 20_000 });
  await expect(page.getByTestId("desmarcar-pessoal")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("desmarcar-pessoal").click();
  await expect(page.getByTestId("marcar-pessoal")).toBeVisible({ timeout: 20_000 });

  await page.goto("/app/contacts");
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Personal", { exact: true })).toHaveCount(0);
  await page.screenshot({ path: "evidence/spec-21/contato-pessoal-volta-sem-selo.png", fullPage: true });
});
