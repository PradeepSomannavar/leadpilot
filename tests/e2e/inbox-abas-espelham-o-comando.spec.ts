import { expect, test } from "./helpers/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { isAgentServing } from "../../lib/ai/agents/in-air";
import { loadEnvLocal } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const env = loadEnvLocal();
const admin: SupabaseClient = createClient(
  env.NEXT_PUBLIC_SUPABASE_URL!,
  env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const WAITING = "Zoraide Fila-Humana";
const ROBOT = "Xisto Robo-Conduzindo";
const SESSION = "aaaaaaaa-e2e0-4000-8000-00000000ab01";

async function clean(orgId: string) {
  for (const name of [WAITING, ROBOT]) {
    const { data: date } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("display_name", name);
    for (const c of date ?? []) {
      await admin
        .from("conversations")
        .delete()
        .eq("contact_id", (c as { id: string }).id);
      await admin
        .from("contacts")
        .delete()
        .eq("id", (c as { id: string }).id);
    }
  }
  await admin.from("channel_sessions").delete().eq("id", SESSION);
}

async function orgHasAutomaticInAr(orgId: string): Promise<boolean> {
  const { data: date } = await admin
    .from("ai_agents")
    .select("kind, is_active, paused_at, published_version_id, archived_at")
    .eq("organization_id", orgId)
    .is("archived_at", null);
  return (date ?? []).some(isAgentServing);
}

async function seed(orgId: string) {
  await clean(orgId);
  const { error: eSess } = await admin.from("channel_sessions").insert({
    id: SESSION,
    organization_id: orgId,
    waha_session_name: `abas-comando-${Date.now()}`,
    webhook_secret_encrypted: "\\x00",
    status: "WORKING",
  });
  if (eSess) throw new Error(`fixture de canal falhou: ${eSess.message}`);

  const now = new Date().toISOString();
  for (const [name, silence] of [
    [WAITING, "infinity"],
    [ROBOT, null],
  ] as const) {
    const { data: ct, error: eCt } = await admin
      .from("contacts")
      .insert({ organization_id: orgId, display_name: name })
      .select("id")
      .single();
    if (eCt) throw new Error(`fixture de contato falhou: ${eCt.message}`);
    const { error: eConv } = await admin.from("conversations").insert({
      organization_id: orgId,
      contact_id: (ct as { id: string }).id,
      channel_session_id: SESSION,
      status: "open",
      assigned_to_user_id: null,
      bot_silenced_until: silence,
      last_inbound_at: now,
      last_message_at: now,
      last_message_preview: "mensagem de teste",
    });
    if (eConv) throw new Error(`fixture de conversa falhou: ${eConv.message}`);
  }
}

test.describe("Inbox: tabs ask who is in charge", () => {
  test.describe.configure({ timeout: 180_000 });

  let orgId = "";

  test.beforeEach(async () => {
    orgId = (readCredentials() as unknown as { org_id: string }).org_id;
    await seed(orgId);
  });

  test.afterEach(async () => {
    if (orgId) await clean(orgId);
  });

  test("Queue only shows those waiting for a PERSON; Automatic shows what the robot drives", async ({
    page,
  }) => {
    await loginAsAdmin(page, readCredentials());
    await page.goto("/app/inbox");

    const list = page.getByRole("main").or(page.locator("body"));
    await expect(list.getByText(WAITING).first()).toBeVisible({ timeout: 30_000 });

    const hasAutomatic = await orgHasAutomaticInAr(orgId);

    await page.getByRole("tab", { name: /Fila/i }).first().click();
    await expect(page.getByText(WAITING).first()).toBeVisible({ timeout: 15_000 });
    if (hasAutomatic) {
      await expect(
        page.getByText(ROBOT),
        "a Fila listou uma conversa que o automático está conduzindo — o defeito voltou",
      ).toHaveCount(0);
    } else {
      await expect(page.getByText(ROBOT).first()).toBeVisible({ timeout: 15_000 });
    }

    await page.getByRole("tab", { name: /Autom/i }).first().click();
    await expect(page.getByText(ROBOT).first()).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText(WAITING),
      "a aba do automático listou uma conversa escalada para humano",
    ).toHaveCount(0);
  });
});
