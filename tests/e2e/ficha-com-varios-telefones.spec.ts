import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;

const SUFFIX = `${Date.now()}`.slice(-8);
const numberWith8 = (n: number) => `+55439${String(n % 100_000_000).padStart(8, "0")}`;
const NUMBER_MAIN = numberWith8(Number(SUFFIX));
const NUMBER_EXTRA = numberWith8(Number(SUFFIX) + 1);
const NUMBER_OF_OTHER_FICHA = numberWith8(Number(SUFFIX) + 2);
const LABEL_EXTRA = `Trabalho ${SUFFIX}`;
const NAME_FICHA = `Ficha Telefones ${SUFFIX}`;
const NAME_OTHER = `Ficha Telefones Outra ${SUFFIX}`;

let idFicha = "";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("display_name", "Ficha Telefones%");
  const ids = ((date ?? []) as { id: string }[]).map((c) => c.id);
  if (ids.length === 0) return;
  await admin.from("contacts").update({ is_merged_into: null }).in("id", ids);
  await admin.from("contacts").delete().in("id", ids);
}

async function createContact(name: string, phone: string): Promise<string> {
  const { data: date, error } = await admin
    .from("contacts")
    .insert({
      organization_id: creds.org_id,
      display_name: name,
      name: name,
      phone_number: phone,
    })
    .select("id")
    .single();
  if (error) throw new Error(`contato ${name}: ${error.message}`);
  return (date as { id: string }).id;
}

async function extrasInDatabase(contactId: string): Promise<{ phone_number: string; tipo: string; whatsapp: string; rotulo: string | null }[]> {
  const { data: date, error } = await admin
    .from("contact_phones")
    .select("phone_number, tipo, whatsapp, rotulo")
    .eq("organization_id", creds.org_id)
    .eq("contact_id", contactId);
  if (error) throw new Error(`contact_phones: ${error.message}`);
  return (date ?? []) as { phone_number: string; tipo: string; whatsapp: string; rotulo: string | null }[];
}

async function mainInDatabase(contactId: string): Promise<string | null> {
  const { data: date, error } = await admin
    .from("contacts")
    .select("phone_number")
    .eq("organization_id", creds.org_id)
    .eq("id", contactId)
    .single();
  if (error) throw new Error(`contacts: ${error.message}`);
  return (date as { phone_number: string | null }).phone_number;
}

function digits(text: string): string {
  return text.replace(/\D/g, "");
}

async function openFicha(page: Page, id: string): Promise<void> {
  await page.goto(`/app/contacts/${id}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(NAME_FICHA, { timeout: 30_000 });
}

function blockOfPhones(page: Page) {
  return page.locator("dt", { hasText: /^Telefones?$/ }).locator("xpath=..");
}

test.describe("List with multiple phones — edit on screen", () => {
  test.describe.configure({ timeout: 240_000, mode: "serial" });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await cleanFixtures();
    idFicha = await createContact(NAME_FICHA, NUMBER_MAIN);
    await createContact(NAME_OTHER, NUMBER_OF_OTHER_FICHA);
  });

  test.afterAll(async () => {
    await cleanFixtures();
  });

  test("add a cell phone with WhatsApp: the number appears on the form and is recorded in the bank", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await openFicha(page, idFicha);

    await page.getByRole("button", { name: "Add phone", exact: true }).click();
    await page.locator("#telefone-novo-numero").fill(NUMBER_EXTRA);
    await page.locator("#telefone-tipo").click();
    await page.getByRole("option", { name: "Mobile", exact: true }).click();
    await page.locator("#telefone-whatsapp").click();
    await page.getByRole("option", { name: "Has WhatsApp", exact: true }).click();
    await page.locator("#telefone-rotulo").fill(LABEL_EXTRA);

    const response = page.waitForResponse(
      (r) => r.url().includes(`/api/v1/contacts/${idFicha}/phones`) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    expect((await response).status()).toBeLessThan(300);

    await page.reload();
    await expect(page.locator("dt", { hasText: /^Telefones$/ })).toBeVisible({ timeout: 20_000 });
    const rowOfExtra = blockOfPhones(page).getByRole("listitem").filter({ hasText: LABEL_EXTRA });
    await expect(rowOfExtra).toBeVisible();
    expect(digits(await rowOfExtra.innerText())).toContain(digits(NUMBER_EXTRA));
    await expect(rowOfExtra).toContainText("Has WhatsApp");

    const extras = await extrasInDatabase(idFicha);
    expect(extras).toHaveLength(1);
    expect(extras[0]).toMatchObject({ tipo: "celular", whatsapp: "sim", rotulo: LABEL_EXTRA });
  });

  test("make main swaps the extra and the old main, in both directions, and the removal of the main is blocked", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await openFicha(page, idFicha);

    const removesOfMain = blockOfPhones(page)
      .getByRole("listitem")
      .filter({ has: page.getByText("Primary", { exact: true }) })
      .getByRole("button", { name: "Remove", exact: true });
    await expect(removesOfMain).toBeDisabled();
    await expect(page.getByText("Make another number primary before removing this one.")).toBeVisible();

    const rowOfExtra = blockOfPhones(page)
      .getByRole("listitem")
      .filter({ hasNot: page.getByText("Primary", { exact: true }) });
    const response = page.waitForResponse(
      (r) => r.url().includes("/primary") && r.request().method() === "POST",
    );
    await rowOfExtra.getByRole("button", { name: "Make primary", exact: true }).click();
    expect((await response).status()).toBeLessThan(300);
    await expect(
      blockOfPhones(page)
        .getByRole("listitem")
        .filter({ has: page.getByText("Primary", { exact: true }) }),
    ).toContainText(LABEL_EXTRA, { timeout: 20_000 });

    expect(digits((await mainInDatabase(idFicha)) ?? "")).toBe(digits(NUMBER_EXTRA));
    const extras = await extrasInDatabase(idFicha);
    expect(extras.map((e) => digits(e.phone_number))).toContain(digits(NUMBER_MAIN));

    await page.reload();
    const rowOfOld = blockOfPhones(page)
      .getByRole("listitem")
      .filter({ hasNot: page.getByText("Primary", { exact: true }) });
    await expect(rowOfOld).toHaveCount(1, { timeout: 20_000 });
    const response2 = page.waitForResponse(
      (r) => r.url().includes("/primary") && r.request().method() === "POST",
    );
    await rowOfOld.getByRole("button", { name: "Make primary", exact: true }).click();
    expect((await response2).status()).toBeLessThan(300);
    expect(digits((await mainInDatabase(idFicha)) ?? "")).toBe(digits(NUMBER_MAIN));
  });

  test("removing the extra makes it disappear from the list and bank", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await openFicha(page, idFicha);

    const rowOfExtra = blockOfPhones(page)
      .getByRole("listitem")
      .filter({ hasNot: page.getByText("Primary", { exact: true }) });
    await expect(rowOfExtra).toHaveCount(1, { timeout: 20_000 });
    const response = page.waitForResponse(
      (r) => r.url().includes("/phones/") && r.request().method() === "DELETE",
    );
    await rowOfExtra.getByRole("button", { name: "Remove", exact: true }).click();
    expect((await response).status()).toBeLessThan(300);

    await page.reload();
    await expect(blockOfPhones(page).getByText("Primary", { exact: true })).toHaveCount(0, {
      timeout: 20_000,
    });
    expect(await extrasInDatabase(idFicha)).toHaveLength(0);
  });

  test("a number that is already from another record is rejected on the screen, with the API message", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await openFicha(page, idFicha);

    await page.getByRole("button", { name: "Add phone", exact: true }).click();
    await page.locator("#telefone-novo-numero").fill(NUMBER_OF_OTHER_FICHA);
    const response = page.waitForResponse(
      (r) => r.url().includes(`/api/v1/contacts/${idFicha}/phones`) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    expect((await response).status()).toBe(409);

    await expect(blockOfPhones(page).getByRole("alert")).toContainText("This number is already on another record.");
    const extras = await extrasInDatabase(idFicha);
    expect(extras.map((e) => digits(e.phone_number))).not.toContain(digits(NUMBER_OF_OTHER_FICHA));
  });
});
