import { expect, test, type Page } from "./helpers/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const env = loadEnvLocal();
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL!,
  env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const CHANNEL = "Canal da prova de domingo";

async function createChannel(orgId: string): Promise<string> {
  await admin.from("channel_sessions").delete().eq("display_name", CHANNEL);
  const { data: date, error } = await admin
    .from("channel_sessions")
    .insert({
      organization_id: orgId,
      display_name: CHANNEL,
      waha_session_name: `prova-domingo-${Date.now()}`,
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    })
    .select("id")
    .single();
  if (error) throw new Error(`fixture de canal falhou: ${error.message}`);
  return (date as { id: string }).id;
}

async function readAllowSunday(sessionId: string): Promise<boolean | null | undefined> {
  const { data: date } = await admin
    .from("channel_knobs")
    .select("allow_sunday")
    .eq("channel_session_id", sessionId)
    .maybeSingle();
  return date === null ? undefined : (date as { allow_sunday: boolean | null }).allow_sunday;
}

async function openFicha(page: Page): Promise<void> {
  await expect(page.getByText(CHANNEL).first()).toBeVisible({ timeout: 20_000 });
  const card = page
    .locator("div")
    .filter({ hasText: CHANNEL })
    .filter({ has: page.getByRole("button", { name: /Proteção de envio/i }) })
    .last();
  await card.getByRole("button", { name: /Proteção de envio/i }).click();
  await expect(
    page.getByText(`Proteção de envio — ${CHANNEL}`),
    "abriu a ficha de outro canal — a medição seria do knob errado",
  ).toBeVisible({ timeout: 10_000 });
}

test.describe.configure({ timeout: 120_000 });

test.describe("Shipping protection: the Switch knows how to say 'don't move'", () => {
  let sessionId = "";
  let orgId = "";

  test.beforeEach(async () => {
    const creds = readCredentials() as unknown as { org_id: string };
    orgId = creds.org_id;
    sessionId = await createChannel(orgId);
  });

  test.afterEach(async () => {
    if (sessionId) await admin.from("channel_sessions").delete().eq("id", sessionId);
  });

  test("saving without touching on Sunday returns the knob to inherited", async ({ page }) => {
    await admin.from("channel_knobs").upsert(
      { organization_id: orgId, channel_session_id: sessionId, allow_sunday: true },
      { onConflict: "organization_id,channel_session_id" },
    );
    expect(await readAllowSunday(sessionId), "fixture não ficou como o previsto").toBe(true);

    await loginAsAdmin(page, readCredentials());
    await page.goto("/app/connections");

    await openFicha(page);

    const sw = page.locator("#allow-sunday");
    await expect(sw).toBeVisible({ timeout: 10_000 });
    await expect(sw).toHaveAttribute("data-state", "checked");

    await page.getByTestId("anti-ban-save").click();
    await expect(page.getByText("Sending protection updated.")).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(() => readAllowSunday(sessionId), {
        timeout: 10_000,
        message: "o save congelou o padrão do dia como override — o defeito voltou",
      })
      .toBeNull();
  });

  test("Turning off Sunday for real continues to become an explicit override", async ({ page }) => {
    await admin.from("channel_knobs").upsert(
      { organization_id: orgId, channel_session_id: sessionId, allow_sunday: null },
      { onConflict: "organization_id,channel_session_id" },
    );

    await loginAsAdmin(page, readCredentials());
    await page.goto("/app/connections");
    await openFicha(page);

    const sw = page.locator("#allow-sunday");
    await expect(sw).toBeVisible({ timeout: 10_000 });
    await expect(sw).toHaveAttribute("data-state", "checked");
    await sw.click();
    await expect(sw).toHaveAttribute("data-state", "unchecked");

    await page.getByTestId("anti-ban-save").click();
    await expect(page.getByText("Sending protection updated.")).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(() => readAllowSunday(sessionId), {
        timeout: 10_000,
        message: "o Switch virou decorativo — a tela oferece e o banco ignora",
      })
      .toBe(false);
  });
});
