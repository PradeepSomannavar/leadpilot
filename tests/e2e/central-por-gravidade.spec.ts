import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;
const days = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const NOTICES = [
  { severity: "info", title: "Informativo de hoje", created_at: days(0) },
  { severity: "warn", title: "Atenção de ontem", created_at: days(1) },
  { severity: "warn", title: "Atenção de três dias", created_at: days(3) },
  { severity: "critical", title: "Crítico de dez dias", created_at: days(10) },
];
const NOTICES_TITLES = NOTICES.map((a) => a.title);

let user = { id: "", email: "" };
let org = "";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

test.beforeAll(async () => {
  const email = `gravidade-${randomUUID()}@invariant.test`;
  const { data: date, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !date.user) throw error;
  user = { id: date.user.id, email };

  const o = await db
    .from("organizations")
    .insert({
      slug: `gravidade-${randomUUID()}`,
      legal_name: "Gravidade",
      display_name: "Gravidade",
      onboarded_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (o.error) throw o.error;
  org = o.data.id;
  const m = await db.from("user_organizations").insert({
    organization_id: org,
    user_id: user.id,
    role: "agent",
    accepted_at: new Date().toISOString(),
  });
  if (m.error) throw m.error;
  const a = await db
    .from("agent_inbox_items")
    .insert(NOTICES.map((x) => ({ ...x, organization_id: org, kind: "handoff", status: "open" })));
  if (a.error) throw a.error;
});

test.afterAll(async () => {
  if (org) {
    const r = await db.from("organizations").delete().eq("id", org);
    if (r.error) throw r.error;
  }
  if (user.id) {
    const r = await db.auth.admin.deleteUser(user.id);
    if (r.error) throw r.error;
  }
});

test("the ancient critic opens the list; among equals, the most recent comes first", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page);
  await page.goto("/app/ai/inbox");

  const rows = page.getByTestId("inbox-item");
  await expect(rows).toHaveCount(NOTICES.length);
  const titles = (await rows.allTextContents()).map(
    (text) => NOTICES_TITLES.find((t) => text.includes(t)) ?? "?",
  );
  expect(titles).toEqual([
    "Crítico de dez dias",
    "Atenção de ontem",
    "Atenção de três dias",
    "Informativo de hoje",
  ]);

  const phrase = page.getByText("Most severe first; ties broken by most recent.");
  await expect(phrase).toBeVisible();
  const measurement = await phrase.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { largura: r.width, altura: r.height, cabe: el.scrollWidth <= el.clientWidth };
  });
  expect(measurement.cabe).toBe(true);
  expect(measurement.altura).toBeGreaterThan(0);

  const folder = info.outputPath("gravidade");
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: `${folder}/central.png`, fullPage: true });

  await page.getByRole("tab", { name: "Resolved" }).click();
  await expect(page.getByText("No resolved notifications")).toBeVisible();
  await expect(phrase).toHaveCount(0);
});
