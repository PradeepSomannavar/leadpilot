import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;
const SUFFIX = randomUUID().slice(0, 8);

let orgId = "";
let channelId = "";
let email = "";

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw error;
  return (date as { id: string }).id;
}

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

async function runScan(page: Page): Promise<{ avisados: number; resolvidos: number }> {
  const secret = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
  expect(secret, "sem segredo interno não dá para chamar o cron").toBeTruthy();
  const r = await page.request.post("/api/v1/cron/canal-mudo-watcher", {
    headers: { authorization: `Bearer ${secret}` },
  });
  expect(r.status(), await r.text()).toBe(200);
  return ((await r.json()) as { data: { avisados: number; resolvidos: number } }).data;
}

const noticeInCentral = (page: Page) =>
  page.getByTestId("inbox-item").filter({ hasText: /modo de teste/i });

test.describe("the channel in test mode notifies the Central", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    email = `canal-mudo-${SUFFIX}@invariant.test`;
    const { data: date, error } = await db.auth.admin.createUser({
      email,
      password: password,
      email_confirm: true,
    });
    if (error || !date.user) throw error;

    orgId = await insert("organizations", {
      slug: `canal-mudo-${SUFFIX}`,
      legal_name: `Canal Mudo ${SUFFIX}`,
      display_name: `Canal Mudo ${SUFFIX}`,
      onboarded_at: new Date().toISOString(),
    });
    const { error: errorBond } = await db.from("user_organizations").insert({
      organization_id: orgId,
      user_id: date.user.id,
      role: "admin",
      accepted_at: new Date().toISOString(),
    });
    if (errorBond) throw errorBond;

    channelId = await insert("channel_sessions", {
      organization_id: orgId,
      waha_session_name: `canal-mudo-${SUFFIX}`,
      display_name: `WhatsApp mudo ${SUFFIX}`,
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
      last_status_change_at: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      metadata: { ai_gate: "allowlist", ai_gate_mode: "pre_go_live", ai_test_phone_numbers: [] },
    });
  });

  test.afterAll(async () => {
    if (orgId) await db.from("organizations").delete().eq("id", orgId);
  });

  test("the warning appears, the number authorized by the screen resolves it, and it disappears", async ({ page }) => {
    const first = await runScan(page);
    expect(first.avisados).toBeGreaterThanOrEqual(1);

    await login(page);
    await page.goto("/app/ai/inbox");
    const notice = noticeInCentral(page);
    await expect(notice.first()).toBeVisible({ timeout: 60_000 });
    await expect(notice.first()).toContainText(/não responde ninguém/i);
    await page.screenshot({ path: "evidence/canal-mudo/01-aviso-na-central.png", fullPage: true });

    const repeated = await runScan(page);
    expect(repeated.avisados).toBe(0);
    await page.reload();
    await expect(noticeInCentral(page)).toHaveCount(1);

    await page.goto("/app/connections");
    await expect(page.getByText(`WhatsApp mudo ${SUFFIX}`, { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole("button", { name: "Configure AI access" }).click();
    const field = page.getByLabel("Numbers authorized for testing");
    await field.fill("+5511999990000");
    await page.getByRole("button", { name: "Save test list" }).click();
    await expect(field).not.toBeVisible();
    await expect
      .poll(
        async () => {
          const { data: date } = await db
            .from("channel_sessions")
            .select("metadata")
            .eq("id", channelId)
            .single();
          const nums = (date as { metadata: { ai_test_phone_numbers?: unknown[] } } | null)?.metadata
            ?.ai_test_phone_numbers;
          return Array.isArray(nums) ? nums.length : 0;
        },
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);
    await page.screenshot({ path: "evidence/canal-mudo/02-numero-autorizado.png", fullPage: true });

    const third = await runScan(page);
    expect(third.resolvidos).toBeGreaterThanOrEqual(1);

    await page.goto("/app/ai/inbox");
    await expect(noticeInCentral(page)).toHaveCount(0);
    await page.screenshot({ path: "evidence/canal-mudo/03-aviso-resolvido.png", fullPage: true });
  });
});
