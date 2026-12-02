import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const FUSODAORG = "Pacific/Kiritimati";

const FUSOQUEOINTLRECUSA = "São Paulo";

test.use({ trace: "on", timezoneId: FUSODAORG });

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;
const orgs: string[] = [];
const users: string[] = [];

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error: errorr } = await db.from(table).insert(value).select("id").single();
  if (errorr) throw errorr;
  return (date as { id: string }).id;
}

async function fixture(timezone: string) {
  const email = `fuso-${randomUUID()}@invariant.test`;
  const { data: date, error: errorr } = await db.auth.admin.createUser({
    email,
    password: password,
    email_confirm: true,
  });
  if (errorr || !date.user) throw errorr;
  users.push(date.user.id);

  const org = await insert("organizations", {
    slug: `fuso-${randomUUID()}`,
    display_name: "Agenda no fuso de quem olha",
    legal_name: "Agenda no fuso de quem olha",
    timezone: timezone,
    onboarded_at: new Date().toISOString(),
  });
  orgs.push(org);

  await insert("user_organizations", {
    organization_id: org,
    user_id: date.user.id,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  return { email };
}

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 30_000 });
}

function sundayNotimezone(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);
  const field = (t: string) => parts.find((p) => p.type === t)!.value;
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(field("weekday"));
  const day = new Date(`${field("year")}-${field("month")}-${field("day")}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - dow);
  return day.toISOString().slice(0, 10);
}

test.afterAll(async () => {
  for (const org of orgs) await db.from("organizations").delete().eq("id", org);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

test("the server paints the week of the configured time zone — without application JavaScript", async ({
  page,
}) => {
  const { email } = await fixture(FUSODAORG);
  await signIn(page, email);

  await page.route("**/_next/static/chunks/**", (route) => route.abort());
  const openIn = new Date();
  await page.goto("/app/agenda");

  const days = await page
    .locator('[data-testid^="coluna-dia-"]')
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")).sort(),
    );

  expect(
    days,
    "o servidor não desenhou a semana — sem sete colunas não há o que medir",
  ).toHaveLength(7);
  expect(days[0], `a primeira pintura veio na semana do SERVIDOR, não na de ${FUSODAORG}`).toBe(
    sundayNotimezone(openIn, FUSODAORG),
  );
});

test("unusable spindle on the bench does not drop the screen — it opens according to the product pattern", async ({
  page,
}) => {
  const { email } = await fixture(FUSOQUEOINTLRECUSA);
  await signIn(page, email);
  await page.goto("/app/agenda");

  await expect(
    page.getByTestId("tela-agenda"),
    `com ${FUSOQUEOINTLRECUSA} gravado, a Agenda não abriu — a escada de fuso deixou de falhar aberta`,
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="coluna-dia-"]').first()).toBeAttached();
});

test.describe("with the browser in another zone than the organization", () => {
  test.use({ timezoneId: "America/Sao_Paulo" });

  test("the grid after hydration shows the SAME week that the server painted", async ({
    page,
  }) => {
    const { email } = await fixture(FUSODAORG);
    await signIn(page, email);

    await page.route("**/_next/static/chunks/**", (route) => route.abort());
    await page.goto("/app/agenda");
    const ofServer = await page
      .locator('[data-testid^="coluna-dia-"]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")).sort(),
      );
    expect(
      ofServer,
      "o servidor não desenhou a semana — sem ela não há o que comparar",
    ).toHaveLength(7);

    await page.unroute("**/_next/static/chunks/**");
    await page.goto("/app/agenda");
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        async () =>
          (
            await page
              .locator('[data-testid^="coluna-dia-"]')
              .evaluateAll((els) =>
                els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")).sort(),
              )
          ).join(","),
        { timeout: 20_000, message: "a grade não chegou a desenhar sete dias com a página viva" },
      )
      .toMatch(/^(\d{4}-\d{2}-\d{2},){6}\d{4}-\d{2}-\d{2}$/);

    const ofBrowser = await page
      .locator('[data-testid^="coluna-dia-"]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")).sort(),
      );

    expect(
      ofBrowser,
      `a grade trocou de semana na hidratação: o servidor pintou ${ofServer[0]} e o ` +
        `navegador desenhou ${ofBrowser[0]}. O relógio da organização deixou de valer ` +
        "para os dois lados (#1350).",
    ).toEqual(ofServer);
  });
});
