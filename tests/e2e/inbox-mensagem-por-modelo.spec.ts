import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/inbox-mensagem-por-modelo");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PREFIX = "Mensagem por Modelo E2E";
const NAME_OF_CONTACT = `${PREFIX} ${Date.now()}`;
const BODY_OF_TEMPLATE = "CORPO DO MODELO DE ENTREGA";
const BODY_OF_TEXT = "RESPOSTA DIGITADA COMUM";

let creds: Creds;
let conversationId = "";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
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

test.describe("Inbox — the message that came out by model says which one and shows the options", () => {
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
          waha_session_name: `e2e-mensagem-por-modelo-${Date.now()}`,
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
      direction: "outbound",
      status: "sent",
      sent_via: "user",
      sent_by_user_id: creds.users.agent!.id,
    };
    const t0 = Date.now();
    const rows = [
      { ...base, type: "text", body: BODY_OF_TEXT, sent_at: new Date(t0).toISOString() },
      {
        ...base,
        type: "template",
        body: BODY_OF_TEMPLATE,
        template_name: "confirmacao_de_entrega_e2e",
        template_language: "pt_BR",
        metadata: { template_buttons: ["Sim, confirmo", "Quero mudar algo"] },
        sent_at: new Date(t0 + 1000).toISOString(),
      },
    ];
    for (const row of rows) {
      const { error } = await admin.from("messages").insert(row);
      if (error) throw new Error(`messages (${row.body}): ${error.message}`);
    }
  });

  test.afterAll(async () => {
    await clean();
  });

  test("the model balloon bears the stamp with the name and options; the common text does not", async ({ page }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/inbox/${conversationId}`);

    await expect(page.getByText(BODY_OF_TEXT, { exact: true })).toBeVisible({ timeout: 60_000 });

    const bubbleWith = (body: string) => page.getByText(body, { exact: true }).locator("xpath=..");
    const ofTemplate = bubbleWith(BODY_OF_TEMPLATE);
    await expect(ofTemplate.getByTestId("selo-do-modelo")).toHaveText(/confirmacao_de_entrega_e2e/);
    const options = ofTemplate.getByRole("list", { name: /Opções enviadas ao cliente|Opciones enviadas al cliente/ });
    await expect(options.getByRole("listitem")).toHaveText(["Sim, confirmo", "Quero mudar algo"]);

    const common = bubbleWith(BODY_OF_TEXT);
    await expect(common.getByTestId("selo-do-modelo")).toHaveCount(0);
    await expect(common.getByRole("list")).toHaveCount(0);

    const boxOfBubble = await ofTemplate.boundingBox();
    for (const item of await options.getByRole("listitem").all()) {
      const box = await item.boundingBox();
      expect(box && boxOfBubble && box.x + box.width <= boxOfBubble.x + boxOfBubble.width + 1).toBeTruthy();
    }

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await ofTemplate.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(EVIDENCE, "01-modelo-com-selo-e-opcoes.png"), animations: "disabled" });
  });
});
