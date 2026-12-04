import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page, type TestInfo } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;

const TITULO = (n: number) => `Fulano de Tal ${n} pediu para falar com uma pessoa`;
const TITULO_NEIGHBOR = "Aviso da organização vizinha";
const HOWMANY = 6;

let user = { id: "", email: "" };
const orgs: string[] = [];

async function insert(table: string, value: Record<string, unknown>) {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

const row = (page: Page, titulo: string) =>
  page.getByTestId("inbox-item").filter({ hasText: titulo });

async function evidence(page: Page, info: TestInfo, name: string) {
  const directory = info.outputPath(name);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/central.png`, fullPage: true });
}

test.beforeAll(async () => {
  const email = `lote-${randomUUID()}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !date.user) throw error;
  user = { id: date.user.id, email };

  for (const n of [0, 1]) {
    const org = await insert("organizations", {
      slug: `lote-${randomUUID()}`,
      legal_name: `Lote ${n}`,
      display_name: `Lote ${n}`,
      onboarded_at: new Date().toISOString(),
    });
    orgs.push(org);
  }
  const member = await db.from("user_organizations").insert({
    organization_id: orgs[0],
    user_id: user.id,
    role: "agent",
    accepted_at: new Date().toISOString(),
  });
  if (member.error) throw member.error;

  for (let i = 0; i < HOWMANY; i += 1) {
    await insert("agent_inbox_items", {
      organization_id: orgs[0],
      kind: "handoff",
      severity: "warn",
      title: TITULO(i),
      body: `Motivo: contrato. Cliente: Fulano de Tal ${i}.`,
      status: "open",
    });
  }
  await insert("agent_inbox_items", {
    organization_id: orgs[1],
    kind: "handoff",
    severity: "warn",
    title: TITULO_NEIGHBOR,
    status: "open",
  });
});

test.afterAll(async () => {
  for (const id of orgs) {
    const r = await db.from("organizations").delete().eq("id", id);
    if (r.error) throw r.error;
  }
  const r = await db.auth.admin.deleteUser(user.id);
  if (r.error) throw r.error;
});

test("One click closes my organization's open accounts and doesn't touch the neighboring one", async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  await page.goto("/app/ai/inbox");

  await expect(row(page, TITULO(0))).toBeVisible();
  await expect(page.getByTestId("inbox-item")).toHaveCount(HOWMANY);
  await evidence(page, info, "antes");

  await page.getByRole("button", { name: "Mark all resolved" }).click();

  await expect(page.getByText("No open notifications")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Mark all resolved" })).toHaveCount(0);
  await evidence(page, info, "depois");

  await page.getByRole("tab", { name: "Resolved" }).click();
  await expect(page.getByTestId("inbox-item")).toHaveCount(HOWMANY);

  const neighbor = await db
    .from("agent_inbox_items")
    .select("status")
    .eq("organization_id", orgs[1]);
  if (neighbor.error) throw neighbor.error;
  expect(neighbor.data.map((l) => l.status)).toEqual(["open"]);
});

test("in Spanish, the title of the notice remains what was recorded (issue #603)", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const reopens = await db
    .from("agent_inbox_items")
    .update({ status: "open" })
    .eq("organization_id", orgs[0]);
  if (reopens.error) throw reopens.error;
  const idioma = await db.auth.admin.updateUserById(user.id, {
    user_metadata: { locale: "es" },
  });
  if (idioma.error) throw idioma.error;

  await login(page);
  await page.goto("/app/ai/inbox");

  await expect(page.getByRole("button", { name: "Marcar todos como resueltos" })).toBeVisible();
  await expect(row(page, TITULO(0))).toBeVisible();
});
