import { randomInt, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
const EVIDENCE = path.join(process.cwd(), "evidence");

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const SUFFIX = randomUUID().slice(0, 8);
const conversations: string[] = [];
const contacts: string[] = [];
let channel = "";
let orgId = "";

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return (date as { id: string }).id;
}

async function conversationWithMessage(name: string, text: string): Promise<string> {
  const contact = await insert("contacts", {
    organization_id: orgId,
    name: name,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
  });
  const conversation = await insert("conversations", {
    organization_id: orgId,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    last_message_at: new Date().toISOString(),
  });
  await insert("messages", {
    organization_id: orgId,
    contact_id: contact,
    conversation_id: conversation,
    channel_session_id: channel,
    direction: "inbound",
    type: "text",
    status: "received",
    body: text,
    sent_at: new Date().toISOString(),
    external_id: `citacao-${SUFFIX}-${randomUUID()}`,
  });
  contacts.push(contact);
  conversations.push(conversation);
  return conversation;
}

async function openConversation(page: Page, conversationId: string): Promise<void> {
  await page.goto(`/app/inbox/${conversationId}`);
  await page.waitForURL(new RegExp(`/app/inbox\\?id=${conversationId}`), { timeout: 60_000 });
  await expect(
    bubbles(page).first(),
    "a conversa semeada abriu sem nenhuma bolha de mensagem — a semeadura falhou",
  ).toBeVisible({ timeout: 30_000 });
}

const bubbles = (page: Page) => page.getByTestId("message-bubble");

test.beforeAll(async () => {
  const { data: date, error } = await db
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", creds.users.agent!.id)
    .limit(1)
    .maybeSingle();
  if (error || !date) throw new Error(`organização do agente: ${error?.message ?? "não achei"}`);
  orgId = (date as { organization_id: string }).organization_id;

  channel = await insert("channel_sessions", {
    organization_id: orgId,
    waha_session_name: `citacao-${SUFFIX}`,
    display_name: `Canal citação ${SUFFIX}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  await conversationWithMessage(`Cliente citação A ${SUFFIX}`, `Bom dia, queria saber do orçamento ${SUFFIX}`);
  await conversationWithMessage(`Cliente citação B ${SUFFIX}`, `Olá, é sobre outro assunto ${SUFFIX}`);
});

test.afterAll(async () => {
  if (conversations.length) await db.from("conversations").delete().in("id", conversations);
  if (contacts.length) await db.from("contacts").delete().in("id", contacts);
  if (channel) await db.from("channel_sessions").delete().eq("id", channel);
});

test.describe("reply quoting", () => {
  test("the quick reply bar preserves the draft and works again when deleting (#3354)", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email);
    const titulo = `Rascunho ${SUFFIX}`;
    const body = `Resposta preparada ${SUFFIX}`;
    const created = await page.request.post("/api/v1/message-templates", {
      data: { title: titulo, body: body, mostrar_na_barra: true },
    });
    expect(created.status()).toBe(201);
    const { data: resource } = (await created.json()) as { data: { id: string } };
    try {
      await openConversation(page, conversations[0]!);
      const bar = page.getByRole("toolbar", { name: "Quick replies" });
      const button = bar.getByRole("button", { name: titulo, exact: true });
      const field = page.getByRole("textbox", { name: "Message", exact: true });
      await page.getByRole("button", { name: "Take over", exact: true }).click();
      await expect(field).toBeEditable();
      await expect(button).toBeEnabled();
      const draft = "Já confirmo o horário com a equipe";
      await field.fill(draft);
      await expect(button).toBeDisabled();
      await expect(button).toHaveAttribute("title", /Envie ou apague o rascunho/);
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(field).toHaveValue(draft);
      fs.mkdirSync("evidence/lote-bugfixes-01a178b3", { recursive: true });
      await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/rascunho-preservado.png" });

      await field.fill("");
      await expect(button).toBeEnabled();
      await button.click();
      await expect(field).toHaveValue(body);
      await field.fill("/rascunho");
      await expect(button).toBeEnabled();
      await page.getByRole("listbox", { name: "Script templates" })
        .getByRole("button", { name: new RegExp(titulo) }).click();
      await expect(field).toHaveValue(body);
      const upload = await page.request.post(`/api/v1/message-templates/${resource.id}/midias`, {
        multipart: { file: { name: "controle.png", mimeType: "image/png", buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT3sAAAAASUVORK5CYII=", "base64",
        ) } },
      });
      expect(upload.status()).toBe(200);
      await page.reload();
      const buttonWithImage = bar.getByRole("button", { name: `🖼 ${titulo}`, exact: true });
      await expect(buttonWithImage).toHaveAttribute("data-recurso-id", resource.id);
      await expect(buttonWithImage).toHaveAttribute("data-recurso-tipo", "texto+imagem");
      await expect(buttonWithImage).toBeEnabled();
      const quantityBefore = await db.from("messages").select("id", { count: "exact", head: true })
        .eq("organization_id", orgId).eq("conversation_id", conversations[0]!);
      expect(quantityBefore.error).toBeNull();
      await buttonWithImage.click();
      const preview = page.getByRole("dialog", { name: "Send attachment", exact: true });
      await expect(preview).toBeVisible();
      await expect(preview.getByRole("img").first()).toBeVisible();
      await expect.poll(() => preview.getByRole("img").first().evaluate((img) => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(preview.getByRole("textbox", { name: "Caption", exact: true })).toHaveValue(body);
      const quantityAfter = await db.from("messages").select("id", { count: "exact", head: true })
        .eq("organization_id", orgId).eq("conversation_id", conversations[0]!);
      expect(quantityAfter.error).toBeNull();
      expect(quantityAfter.count).toBe(quantityBefore.count);
      await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/resposta-com-imagem-sem-enviar.png" });
      await preview.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(preview).not.toBeVisible();
    } finally {
      const removed = await page.request.delete(`/api/v1/message-templates/${resource.id}`);
      expect(removed.ok(), "limpeza da resposta rápida do próprio caso").toBe(true);
    }
  });

  test("the reply button reveals the track, and × undoes it", async ({ page }) => {
    await login(page, creds.users.agent!.email);
    await openConversation(page, conversations[0]!);

    const options = bubbles(page).first().getByRole("button", { name: /Opções da mensagem/i });
    await bubbles(page).first().hover();
    await expect(options).toBeVisible();
    await options.click();
    const responder = page.getByRole("menuitem", { name: /Responder a esta mensagem/i });
    await expect(responder).toBeVisible();
    await responder.click();

    const cancel = page.getByRole("button", { name: /Cancelar resposta/i });
    await expect(cancel).toBeVisible();
    await page.screenshot({
      path: path.join(EVIDENCE, "responder-citando-faixa.png"),
      fullPage: false,
    });

    await cancel.click();
    await expect(cancel).toHaveCount(0);
  });

  test("switch conversations CLEAR the quote", async ({ page }) => {
    await login(page, creds.users.agent!.email);
    await openConversation(page, conversations[0]!);

    await bubbles(page).first().hover();
    await bubbles(page).first().getByRole("button", { name: /Opções da mensagem/i }).click();
    await page.getByRole("menuitem", { name: /Responder a esta mensagem/i }).click();
    await expect(page.getByRole("button", { name: /Cancelar resposta/i })).toBeVisible();

    await openConversation(page, conversations[1]!);

    await expect(
      page.getByRole("button", { name: /Cancelar resposta/i }),
      "a citação sobreviveu à troca de conversa",
    ).toHaveCount(0);
  });
});


test("Only yours: free opening assumes and subsequent attempts do not repeat effects", async ({ page }) => {
  const previous = await db.from("organizations").select("settings").eq("id", orgId).single();
  expect(previous.error).toBeNull();
  expect((await db.from("organizations").update({ settings: { ...previous.data!.settings, visibility_mode: "own" } }).eq("id", orgId)).error).toBeNull();
  const name = `Claim próprio ${SUFFIX}`;
  const contact = await insert("contacts", { organization_id: orgId, name: name, display_name: name, phone_number: `+55119${randomInt(10_000_000, 100_000_000)}` });
  contacts.push(contact);
  let leadId: string | undefined;
  try {
    const stage = await db.from("crm_stages").select("id,pipeline_id").eq("organization_id", orgId).order("position").limit(1).single();
    expect(stage.error).toBeNull();
    leadId = await insert("crm_leads", { organization_id: orgId, pipeline_id: stage.data!.pipeline_id, stage_id: stage.data!.id,
      title: name, contact_id: contact, position_in_stage: 0.5, source: "manual", owner_kind: "user", owner_user_id: creds.users.agent!.id });
    await login(page, creds.users.agent!.email);
    const entrada = { contact_id: contact, channel_session_id: channel };
    const opening = await page.request.post("/api/v1/conversations/open-with-contact", { data: entrada });
    expect(opening.status()).toBe(200);
    const id = ((await opening.json()) as { data: { conversation_id: string } }).data.conversation_id;
    conversations.push(id);
    const counts = async () => {
      const queries = await Promise.all([
        db.from("conversation_assignment_events").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("conversation_id", id).eq("reason", "claim"),
        db.from("api_audit_log").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("resource_id", id).eq("action", "conversation.claimed"),
        db.from("event_log").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("entity_id", id).eq("event_type", "conversation.claimed"),
        db.from("crm_lead_activities").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("source_id", id).eq("type", "conversation_claimed"),
      ]);
      for (const q of queries) expect(q.error).toBeNull();
      return queries.map((q) => q.count);
    };
    await expect.poll(counts).toEqual([1, 1, 1, 1]);
    const disputas = await Promise.all([
      page.request.post(`/api/v1/conversations/${id}/claim`, { data: {} }),
      page.request.post(`/api/v1/conversations/${id}/claim`, { data: {} }),
    ]);
    expect(disputas.map((r) => r.status())).toEqual([409, 409]);
    expect((await page.request.post("/api/v1/conversations/open-with-contact", { data: entrada })).status()).toBe(200);
    expect(await counts()).toEqual([1, 1, 1, 1]);
    const owner = await db.from("conversations").select("assigned_to_user_id").eq("organization_id", orgId).eq("id", id).single();
    expect(owner.error).toBeNull();
    expect(owner.data!.assigned_to_user_id).toBe(creds.users.agent!.id);
    const card = await db.from("crm_leads").select("owner_user_id").eq("organization_id", orgId).eq("id", leadId).single();
    expect(card.error).toBeNull();
    expect(card.data!.owner_user_id).toBe(creds.users.agent!.id);
    await page.goto(`/app/inbox?id=${id}`);
    await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeEditable();
    fs.mkdirSync("evidence/lote-bugfixes-01a178b3", { recursive: true });
    await page.screenshot({ path: "evidence/lote-bugfixes-01a178b3/conversa-propria-aberta.png" });
  } finally {
    expect((await db.from("organizations").update({ settings: previous.data!.settings }).eq("id", orgId)).error).toBeNull();
    if (leadId) expect((await db.from("crm_leads").delete().eq("organization_id", orgId).eq("id", leadId)).error).toBeNull();
  }
});
