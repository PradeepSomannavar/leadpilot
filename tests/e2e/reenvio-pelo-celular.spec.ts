import { randomInt, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Locator, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
test.describe.configure({ mode: "serial", timeout: 120_000 });

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
const EVIDENCE = path.join(process.cwd(), "evidence", "reenvio-pelo-celular-20261021");
fs.mkdirSync(EVIDENCE, { recursive: true });

const WIDTH = 390;

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const SUFFIX = randomUUID().slice(0, 8);
const TEXT_HUMAN = `Seu pedido sai amanhã ${SUFFIX}`;
const TEXT_STOPPED = `Confirma o endereço? ${SUFFIX}`;
const TEXT_IA = `Resposta automática que falhou ${SUFFIX}`;
let orgId = "";
let channel = "";
let contact = "";
let conversation = "";

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return (date as { id: string }).id;
}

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
    waha_session_name: `reenvio-${SUFFIX}`,
    display_name: `Canal reenvio ${SUFFIX}`,
    status: "WORKING",
    metadata: { disabled: true },
    webhook_secret_encrypted: "\\x00",
  });
  contact = await insert("contacts", {
    organization_id: orgId,
    name: `Cliente reenvio ${SUFFIX}`,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
  });
  conversation = await insert("conversations", {
    organization_id: orgId,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    last_message_at: new Date().toISOString(),
  });
  const base = { organization_id: orgId, contact_id: contact, conversation_id: conversation, channel_session_id: channel, type: "text" };
  await insert("messages", {
    ...base,
    direction: "inbound",
    status: "received",
    body: `Oi, quando chega meu pedido? ${SUFFIX}`,
    sent_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    external_id: `reenvio-${SUFFIX}-entrada`,
  });
  await insert("messages", {
    ...base,
    direction: "outbound",
    status: "failed",
    sent_via: "ai",
    error_code: "channel_disabled",
    error_message: "Este canal está desativado.",
    body: TEXT_IA,
    sent_at: new Date(Date.now() - 19 * 60_000).toISOString(),
  });
});

test.afterAll(async () => {
  if (conversation) {
    await db.from("agent_inbox_items").delete().eq("organization_id", orgId).eq("ref_id", conversation);
    await db.from("conversations").delete().eq("id", conversation);
  }
  if (contact) await db.from("contacts").delete().eq("id", contact);
  if (channel) await db.from("channel_sessions").delete().eq("id", channel);
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.agent!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
  const tap = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  expect(tap, "o navegador do teste não emula toque — nada aqui mediria o celular").toBe(true);
}

async function open(page: Page): Promise<void> {
  await page.goto(`/app/inbox/${conversation}`);
  await page.waitForURL(new RegExp(`/app/inbox\\?id=${conversation}`), { timeout: 60_000 });
  await expect(bubbles(page).first()).toBeVisible({ timeout: 30_000 });
}

const bubbles = (page: Page) => page.getByTestId("message-bubble");
const bubble = (page: Page, text: string) => bubbles(page).filter({ hasText: text });
const tryOfNew = (b: Locator) => b.getByRole("button", { name: "Try again" });

async function measure(l: Locator) {
  return l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, height: r.height };
  });
}

test.describe("forwarding by cell phone", () => {
  test("C-1 the bubble that failed says why and offers to try again with 44px", async ({ page }) => {
    await signIn(page);
    await open(page);
    await page.getByRole("textbox", { name: "Message" }).fill(TEXT_HUMAN);
    await page.getByRole("button", { name: "Send", exact: true }).tap();

    const b = bubble(page, TEXT_HUMAN);
    await expect(b.getByText("Failed")).toBeVisible({ timeout: 30_000 });
    const motivo = b.getByTestId("motivo-da-falha");
    await expect(motivo).toHaveText("This number is turned off. Turn it back on in Connections to send.");
    const textOfBubble = (await b.innerText()).toLowerCase();
    expect(textOfBubble, "código do canal à vista").not.toMatch(/channel_disabled|_error/);
    expect(textOfBubble, "endereço interno à vista").not.toContain("http");

    const button = tryOfNew(b);
    await expect(button).toBeVisible();
    const r = await measure(button);
    expect(r.height, `altura ${r.height}`).toBeGreaterThanOrEqual(44);
    expect(r.width, `largura ${r.width}`).toBeGreaterThanOrEqual(44);
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(WIDTH);

    const reachesOptions = await b.getByRole("button", { name: "Message options" }).evaluate((el) => {
      const s = el.getBoundingClientRect();
      const y = s.top + s.height / 2;
      const catches = (x: number) => document.elementFromPoint(x, y)?.closest('button[aria-label="Opções da mensagem"]') === el;
      return { desenho: s.width, esquerda: catches(s.left - 10), direita: catches(s.right + 10) };
    });
    expect(reachesOptions.esquerda && reachesOptions.direita, JSON.stringify(reachesOptions)).toBe(true);

    await page.screenshot({ path: path.join(EVIDENCE, "c1-bolha-que-falhou.png") });
  });

  test("C-2 retrying changes the same bubble, which stays in place while nothing is sent", async ({ page }) => {
    await signIn(page);
    await open(page);
    const responseOfCustomer = `Alguma novidade? ${SUFFIX}`;
    await insert("messages", {
      organization_id: orgId, contact_id: contact, conversation_id: conversation, channel_session_id: channel,
      type: "text", direction: "inbound", status: "received", body: responseOfCustomer,
      sent_at: new Date().toISOString(), external_id: `reenvio-${SUFFIX}-depois`,
    });
    await expect(bubble(page, responseOfCustomer)).toBeVisible({ timeout: 30_000 });
    const { error } = await db.from("channel_sessions").update({ metadata: {}, status: "STARTING" }).eq("id", channel);
    expect(error?.message ?? null).toBeNull();

    const b = bubble(page, TEXT_HUMAN);
    const before = await bubbles(page).count();
    await tryOfNew(b).tap();

    await expect(b.getByText("Not sent — no connection")).toBeVisible({ timeout: 30_000 });
    await expect(b.getByText("Waiting for connection"), "promete um envio que ninguém faz").toHaveCount(0);
    await expect(b.getByText("Failed")).toHaveCount(0);
    await expect(tryOfNew(b), "a mensagem parada sem conexão ficou sem saída").toBeVisible();
    expect(await bubbles(page).count(), "nasceu uma segunda bolha em vez de mudar a mesma").toBe(before);
    const order = await bubbles(page).allInnerTexts();
    const my = order.findIndex((txt) => txt.includes(TEXT_HUMAN));
    const ofCustomer = order.findIndex((txt) => txt.includes(responseOfCustomer));
    expect(my, `a bolha que não saiu mudou de lugar: ${my} vs ${ofCustomer}`).toBeLessThan(ofCustomer);

    await page.screenshot({ path: path.join(EVIDENCE, "c2-nao-enviada-sem-conexao.png") });
  });

  test("C-3 when it may have arrived, the tone asks for confirmation before", async ({ page }) => {
    const tenMinutes = new Date(Date.now() - 10 * 60_000).toISOString();
    await insert("messages", {
      organization_id: orgId, contact_id: contact, conversation_id: conversation, channel_session_id: channel,
      type: "text", direction: "outbound", status: "sending", sent_via: "user",
      sent_by_user_id: creds.users.agent!.id, body: TEXT_STOPPED, sent_at: tenMinutes, created_at: tenMinutes,
    });
    const secret = process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
    expect(secret, "sem segredo interno não dá para chamar o cron").toBeTruthy();
    const cron = await page.request.post("/api/v1/cron/recover-stuck-messages", {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(cron.status(), await cron.text()).toBe(200);
    const { data: row } = await db.from("messages").select("status, error_code")
      .eq("conversation_id", conversation).eq("body", TEXT_STOPPED).single();
    expect(row, "o cron não marcou a linha parada").toEqual({ status: "failed", error_code: "send_timeout" });

    await signIn(page);
    await open(page);
    const b = bubble(page, TEXT_STOPPED);
    await expect(b.getByTestId("motivo-da-falha")).toHaveText(
      "WhatsApp didn't confirm the send in time. The message may have arrived.",
    );

    await tryOfNew(b).tap();
    const notice = page.getByRole("alertdialog");
    await expect(notice).toContainText("Confira no WhatsApp do cliente antes de enviar de novo.");
    const box = await measure(notice);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(WIDTH);
    await page.screenshot({ path: path.join(EVIDENCE, "c3-confirmacao.png") });
    await notice.getByRole("button", { name: "Cancel" }).tap();
    await expect(notice).toHaveCount(0);
    await expect(b.getByText("Failed")).toBeVisible();

    await tryOfNew(b).tap();
    await page.getByRole("alertdialog").getByRole("button", { name: "Send again" }).tap();
    await expect(b.getByText("Not sent — no connection")).toBeVisible({ timeout: 30_000 });
  });

  test("C-4 AI message that failed shows the reason and has no button", async ({ page }) => {
    await signIn(page);
    await open(page);
    const b = bubble(page, TEXT_IA);
    await expect(b.getByTestId("motivo-da-falha")).toBeVisible();
    await expect(tryOfNew(b)).toHaveCount(0);
  });
});
