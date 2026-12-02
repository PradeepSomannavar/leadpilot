import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/inbox-rotulo-de-origem");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PREFIX = "Rotulo de Origem E2E";
const NAME_OF_CONTACT = `${PREFIX} ${Date.now()}`;

let creds: Creds;
let conversationId = "";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function clean(): Promise<void> {
  const { data: date } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("display_name", `${PREFIX}%`);
  const ids = ((date as Array<{ id: string }> | null) ?? []).map((c) => c.id);
  if (ids.length === 0) return;
  await admin.from("messages").delete().in("contact_id", ids);
  await admin.from("conversations").delete().in("contact_id", ids);
  await admin.from("contacts").delete().in("id", ids);
}

test.describe("Inbox — the balloon tells you where the message came from", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    await clean();

    const { data: sessionExisting } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    let sessionId = (sessionExisting as { id: string } | null)?.id ?? null;
    if (!sessionId) {
      const { data: date, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-rotulo-origem-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessionId = (date as { id: string }).id;
    }

    const { data: contact, error: errorContact } = await admin
      .from("contacts")
      .insert({
        organization_id: creds.org_id,
        display_name: NAME_OF_CONTACT,
        phone_number: `+55119${String(Date.now()).slice(-8)}`,
      })
      .select("id")
      .single();
    if (errorContact) throw new Error(`contacts: ${errorContact.message}`);
    const contactId = (contact as { id: string }).id;

    const { data: conversation, error: errorConversation } = await admin
      .from("conversations")
      .insert({
        organization_id: creds.org_id,
        contact_id: contactId,
        channel_session_id: sessionId,
        status: "open",
        last_message_at: new Date().toISOString(),
        last_inbound_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (errorConversation) throw new Error(`conversations: ${errorConversation.message}`);
    conversationId = (conversation as { id: string }).id;

    const base = {
      organization_id: creds.org_id,
      conversation_id: conversationId,
      channel_session_id: sessionId,
      contact_id: contactId,
      type: "text" as const,
    };
    const t0 = Date.now();
    const rows = [
      { ...base, direction: "inbound", status: "delivered", sent_via: "external_device", body: "PERGUNTA DO CLIENTE", sent_at: new Date(t0).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "external_device", body: "RESPOSTA PELO CELULAR", sent_at: new Date(t0 + 1000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "ai", body: "RESPOSTA DO AGENTE", sent_at: new Date(t0 + 2000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "user", sent_by_user_id: creds.users.agent!.id, body: "RESPOSTA DIGITADA POR MIM", sent_at: new Date(t0 + 3000).toISOString() },
      { ...base, direction: "outbound", status: "sent", sent_via: "user", sent_by_user_id: creds.users.manager!.id, body: "RESPOSTA DIGITADA PELO COLEGA", sent_at: new Date(t0 + 4000).toISOString() },
    ];
    for (const row of rows) {
      const { error: errorMsg } = await admin.from("messages").insert(row);
      if (errorMsg) throw new Error(`messages (${row.body}): ${errorMsg.message}`);
    }
  });

  test.afterAll(async () => {
    await clean();
  });

  test("each balloon sent bears the name of its origin, and the one received bears no", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/inbox/${conversationId}`);

    const ofCustomer = page.locator("text=PERGUNTA DO CLIENTE").first();
    await expect(ofCustomer).toBeVisible({ timeout: 60_000 });

    const bubbleWith = (body: string) =>
      page.getByText(body, { exact: true }).locator("xpath=..");

    const expected: Array<[string, string]> = [
      ["RESPOSTA PELO CELULAR", "Mobile"],
      ["RESPOSTA DO AGENTE", "AI"],
      ["RESPOSTA DIGITADA POR MIM", "You"],
      ["RESPOSTA DIGITADA PELO COLEGA", "Agent"],
    ];

    for (const [body, label] of expected) {
      const bubble = bubbleWith(body);
      await expect(bubble, `a mensagem "${body}" não apareceu na conversa`).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        bubble,
        `o balão de "${body}" devia dizer "${label}" — é o que messages.sent_via gravou`,
      ).toContainText(label);
    }

    await expect(
      bubbleWith("RESPOSTA DIGITADA PELO COLEGA"),
      "o balão do colega não pode dizer 'Você' — sent_via='user' não diz QUAL humano digitou",
    ).not.toContainText("You");

    const bubbleOfCustomer = bubbleWith("PERGUNTA DO CLIENTE");
    for (const label of ["Mobile", "AI", "You", "Agent"]) {
      await expect(
        bubbleOfCustomer,
        `a mensagem do cliente não pode levar o rótulo "${label}"`,
      ).not.toContainText(label);
    }

    await capture(page, "conversa-com-rotulos-de-origem");
  });
});
