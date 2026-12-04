import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { esperarCacheCurtoVencer, esperarEscritaDeFora } from "./helpers/cache-curto";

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
const NAME = `Contato Email ${suffix}`;
const EMAIL = `contato.email.${suffix}@exemplo.com.br`;

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

test("the email entered on the contact screen is saved", async ({ page }) => {
  await login(page);

  const created = await page.request.post("/api/v1/contacts", {
    data: { display_name: NAME, source: "manual" },
  });
  expect(created.status(), "não deu para criar o contato de teste").toBe(201);
  const body = (await created.json()) as { data: { contact: { id: string } } };
  const contactId = body.data.contact.id;

  await page.goto(`/app/contacts/${contactId}`);
  await expect(page.getByText(NAME).first()).toBeVisible({ timeout: 20_000 });

  await expect(page.getByText(EMAIL)).toHaveCount(0);

  await page.getByRole("button", { name: /editar/i }).first().click();
  const field = page.locator("#ec-email");
  await field.waitFor({ state: "visible", timeout: 10_000 });
  await field.fill(EMAIL);
  await page.getByRole("button", { name: /^salvar$/i }).click();

  await expect(
    page.getByText(EMAIL).first(),
    "o e-mail salvo tem de aparecer na ficha do contato",
  ).toBeVisible({ timeout: 20_000 });

  await page.reload();
  await expect(page.getByText(EMAIL).first()).toBeVisible({ timeout: 20_000 });

  const read = await page.request.get(`/api/v1/contacts/${contactId}`);
  expect(read.status()).toBe(200);
  const raw = (await read.json()) as {
    data: { contact?: { email: string; email_normalized: string } } & {
      email?: string;
      email_normalized?: string;
    };
  };
  const ficha = raw.data.contact ?? (raw.data as { email: string; email_normalized: string });
  expect(ficha.email).toBe(EMAIL);
  expect(
    ficha.email_normalized,
    "o Postgres deriva a coluna — era só não escrever nela",
  ).toBe(EMAIL.toLowerCase());

  await page.screenshot({ path: "evidence/spec-17/contato-com-email-salvo.png", fullPage: true });
});

test("invalid document notifies in the field; fix allows create and empty remains optional (#3496)", async ({
  page,
}) => {
  await login(page);
  await page.goto("/app/contacts");
  const createdLocal: string[] = [];
  const documentsSent: unknown[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname === "/api/v1/contacts") {
      documentsSent.push((req.postDataJSON() as { cpf?: string }).cpf);
    }
  });
  try {
    await page.getByRole("button", { name: "New contact", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New contact", exact: true });
    await dialog.getByLabel("Name", { exact: true }).fill(`Documento corrigido ${suffix}`);
    await dialog.getByLabel("Email", { exact: true }).fill(`documento.${suffix}@example.test`);
    const document = dialog.getByLabel(/CPF/);
    await document.fill("123.456.789-00");
    await document.press("Tab");
    await expect(dialog.getByRole("alert")).toHaveText("CPF inválido");
    await expect(document).toHaveAttribute("aria-invalid", "true");
    await expect(document).toHaveAttribute("aria-describedby", "cpf-erro");
    fs.mkdirSync("evidence/lote-bugfixes-01a178b3", { recursive: true });
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/documento-invalido-junto-do-campo.png" });
    await expect(dialog.getByRole("button", { name: "Create contact", exact: true })).toBeDisabled();
    await expect(dialog.getByRole("alert")).toHaveText("CPF inválido");

    await document.fill("529.982.247-25");
    await document.press("Tab");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Create contact", exact: true })).toBeEnabled();
    const saved = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/contacts",
    );
    await dialog.getByRole("button", { name: "Create contact", exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    createdLocal.push(
      ((await response.json()) as { data: { contact: { id: string } } }).data.contact.id,
    );
    await expect(dialog).not.toBeVisible();
    expect(documentsSent).toEqual(["529.982.247-25"]);

    await page.getByRole("button", { name: "New contact", exact: true }).click();
    await dialog.getByLabel("Name", { exact: true }).fill(`Sem documento ${suffix}`);
    await dialog.getByLabel("Email", { exact: true }).fill(`sem.documento.${suffix}@example.test`);
    await dialog.getByLabel(/CPF/).focus();
    await dialog.getByLabel(/CPF/).press("Tab");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    const savedWithoutDocument = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/contacts",
    );
    await dialog.getByRole("button", { name: "Create contact", exact: true }).click();
    const withoutDocument = await savedWithoutDocument;
    expect(withoutDocument.status()).toBe(201);
    createdLocal.push(
      ((await withoutDocument.json()) as { data: { contact: { id: string } } }).data.contact.id,
    );
    await expect(dialog).not.toBeVisible();
    expect(documentsSent).toEqual(["529.982.247-25", undefined]);
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/contatos-criados-apos-validacao.png" });
  } finally {
    for (const id of createdLocal) {
      const removed = await page.request.delete(`/api/v1/contacts/${id}`);
      expect(removed.ok(), "limpeza do contato do próprio caso").toBe(true);
    }
  }
});

test("document follows Portugal: Brazilian CPF does not pass as NIF", async ({ page }) => {
  test.setTimeout(150_000);
  const connection = credenciaisSupabaseDeTeste();
  const db = createClient(connection.url, connection.serviceRole, { auth: { persistSession: false } });
  const previous = await db.from("organizations").select("country").eq("id", creds.org_id).single();
  expect(previous.error).toBeNull();
  const changed = await db.from("organizations").update({ country: "PT" }).eq("id", creds.org_id);
  expect(changed.error).toBeNull();
  let contactId: string | undefined;
  try {
    await login(page);
    const dialog = page.getByRole("dialog", { name: "New contact", exact: true });
    const document = dialog.getByLabel(/NIF/);
    await esperarEscritaDeFora(async () => {
      await page.goto("/app/contacts");
      await page.getByRole("button", { name: "New contact", exact: true }).click();
      await expect(document).toBeVisible({ timeout: 3_000 });
    });
    await dialog.getByLabel("Name", { exact: true }).fill(`Documento PT ${suffix}`);
    await document.fill("52998224725");
    await document.press("Tab");
    await expect(dialog.getByRole("alert")).toHaveText("NIF inválido");
    await expect(document).toHaveAttribute("aria-invalid", "true");
    await document.fill("123456789");
    await document.press("Tab");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/contacts");
    await dialog.getByRole("button", { name: "Create contact", exact: true }).click();
    const response = await saved;
    expect(response.status()).toBe(201);
    contactId = ((await response.json()) as { data: { contact: { id: string } } }).data.contact.id;
    await expect(dialog).not.toBeVisible();
  } finally {
    if (contactId) expect((await page.request.delete(`/api/v1/contacts/${contactId}`)).ok()).toBe(true);
    expect((await db.from("organizations").update({ country: previous.data!.country }).eq("id", creds.org_id)).error).toBeNull();
    await esperarCacheCurtoVencer();
  }
});
