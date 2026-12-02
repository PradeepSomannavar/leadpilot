import { randomInt, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { deflateSync } from "node:zlib";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

test.use({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
test.describe.configure({ timeout: 120_000 });

interface E2ECreds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const creds = JSON.parse(fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8")) as E2ECreds;
const EVIDENCE = path.join(process.cwd(), "evidence", "inbox-baixar-midia-e-ordem");
fs.mkdirSync(EVIDENCE, { recursive: true });

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, { auth: { persistSession: false } });

const SUFFIX = randomUUID().slice(0, 8);
let orgId = "";
let channel = "";
let contact = "";
let conversation = "";
const paths: string[] = [];
const fotos: Array<{ id: string; bytes: Buffer }> = [];
const pdfs: Array<{ id: string; nome: string }> = [];

function png(width: number, height: number, [r, g, b]: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const block = (type: string, dateLocal: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(dateLocal.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), dateLocal]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([size, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    block("IHDR", ihdr),
    block("IDAT", deflateSync(raw)),
    block("IEND", Buffer.alloc(0)),
  ]);
}

const idInvertido = (group: string, n: number) =>
  `${SUFFIX}-${group}000-4000-8000-${String(9 - n).padStart(12, "0")}`;

test.beforeAll(async () => {
  const { data: date, error } = await db
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", creds.users.agent!.id)
    .limit(1)
    .maybeSingle();
  if (error || !date) throw new Error(`organização do agente: ${error?.message ?? "não achei"}`);
  orgId = (date as { organization_id: string }).organization_id;

  const insert = async (table: string, values: Record<string, unknown>) => {
    const r = await db.from(table).insert(values).select("id").single();
    if (r.error) throw new Error(`${table}: ${r.error.message}`);
    return (r.data as { id: string }).id;
  };
  channel = await insert("channel_sessions", {
    organization_id: orgId,
    waha_session_name: `baixar-midia-${SUFFIX}`,
    display_name: `Canal mídia ${SUFFIX}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  contact = await insert("contacts", {
    organization_id: orgId,
    name: `Cliente mídia ${SUFFIX}`,
    phone_number: `+5527${randomInt(100000000, 1000000000)}`,
  });
  conversation = await insert("conversations", {
    organization_id: orgId,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    last_message_at: new Date().toISOString(),
  });

  const secondOfFotos = Math.floor(Date.now() / 1000) * 1000 - 120_000;
  const colors: Array<[number, number, number]> = [[37, 99, 235], [22, 163, 74], [234, 88, 12]];
  const pdfBytes = fs.readFileSync(path.join(process.cwd(), "tests/fixtures/sample-text.pdf"));
  const rows: Record<string, unknown>[] = [];
  for (const n of [1, 2, 3]) {
    const id = idInvertido("f", n);
    const bytes = png(320, 240, colors[n - 1]!);
    const pathLocal = `${orgId}/${conversation}/${id}.png`;
    const up = await db.storage.from("whatsapp-media").upload(pathLocal, bytes, { contentType: "image/png" });
    if (up.error) throw new Error(`upload foto ${n}: ${up.error.message}`);
    paths.push(pathLocal);
    fotos.push({ id, bytes });
    rows.push({
      id, organization_id: orgId, conversation_id: conversation, contact_id: contact, channel_session_id: channel,
      type: "image", direction: "inbound", status: "received", body: `Foto ${n}`,
      media_mime: "image/png", media_storage_path: pathLocal, media_size_bytes: bytes.length,
      sent_at: new Date(secondOfFotos).toISOString(),
      created_at: new Date(secondOfFotos + 900 + n * 10).toISOString(),
      external_id: `baixar-${SUFFIX}-f${n}`, metadata: {},
    });
  }
  for (const n of [1, 2, 3]) {
    const id = idInvertido("d", n);
    const name = `documento-teste-${n}.pdf`;
    const pathLocal = `${orgId}/${conversation}/${id}.pdf`;
    const up = await db.storage.from("whatsapp-media").upload(pathLocal, pdfBytes, { contentType: "application/pdf" });
    if (up.error) throw new Error(`upload pdf ${n}: ${up.error.message}`);
    paths.push(pathLocal);
    pdfs.push({ id, nome: name });
    rows.push({
      id, organization_id: orgId, conversation_id: conversation, contact_id: contact, channel_session_id: channel,
      type: "document", direction: "inbound", status: "received",
      media_mime: "application/pdf", media_storage_path: pathLocal, media_size_bytes: pdfBytes.length,
      sent_at: new Date(secondOfFotos + 30_000).toISOString(),
      created_at: new Date(secondOfFotos + 30_900 + n * 10).toISOString(),
      external_id: `baixar-${SUFFIX}-d${n}`, metadata: { media_filename: name },
    });
  }
  const { error: e } = await db.from("messages").insert(rows.reverse());
  if (e) throw new Error(`messages: ${e.message}`);
});

test.afterAll(async () => {
  if (paths.length) await db.storage.from("whatsapp-media").remove(paths);
  if (conversation) await db.from("conversations").delete().eq("id", conversation);
  if (contact) await db.from("contacts").delete().eq("id", contact);
  if (channel) await db.from("channel_sessions").delete().eq("id", channel);
});

async function openConversation(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.agent!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
  await page.goto(`/app/inbox?filter=all&id=${conversation}`);
  await expect(page.getByTestId("message-bubble").first()).toBeVisible({ timeout: 30_000 });
}

const bubble = (page: Page, text: string) =>
  page.getByTestId("message-bubble").filter({ hasText: text });

test("photos and PDFs sent at the same second appear in the order they arrived", async ({ page }) => {
  await openConversation(page);
  await expect(bubble(page, "documento-teste-3.pdf")).toBeVisible();
  const order = await page.getByTestId("message-bubble").evaluateAll((els) =>
    els
      .map((el) => {
        const t = el.textContent ?? "";
        return t.match(/Foto \d|documento-teste-\d\.pdf/)?.[0] ?? null;
      })
      .filter(Boolean),
  );
  expect(order).toEqual([
    "Foto 1", "Foto 2", "Foto 3",
    "documento-teste-1.pdf", "documento-teste-2.pdf", "documento-teste-3.pdf",
  ]);
  await bubble(page, "Foto 1").scrollIntoViewIfNeeded();
  await expect(bubble(page, "Foto 1").getByRole("link", { name: "Download image" })).toBeVisible();
  await expect(bubble(page, "Foto 2").getByRole("link", { name: "Download image" })).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "01-ordem-das-fotos.png") });
  await bubble(page, "documento-teste-3.pdf").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(EVIDENCE, "02-ordem-dos-pdfs.png") });
});

test("the photo downloads via thumbnail, enlarged photo and menu, with name and bytes", async ({ page }) => {
  await openConversation(page);
  const photo1 = bubble(page, "Foto 1");
  await photo1.scrollIntoViewIfNeeded();
  const nameExpected = new RegExp(`^foto-\\d{4}-\\d{2}-\\d{2}-\\d{2}h\\d{2}-${fotos[0]!.id.replace(/-/g, "").slice(0, 6)}\\.png$`);

  const button = photo1.getByRole("link", { name: "Download image" });
  await expect(button).toBeVisible();
  const box = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { largura: r.width, altura: r.height, noCentro: !!target && el.contains(target) };
  });
  expect(box.noCentro, "nada cobre o botão de baixar da miniatura").toBe(true);
  expect(box.largura).toBeGreaterThanOrEqual(24);
  await page.screenshot({ path: path.join(EVIDENCE, "03-miniatura-com-baixar.png") });
  const [d1] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(d1.suggestedFilename()).toMatch(nameExpected);
  expect(fs.readFileSync((await d1.path())!)).toEqual(fotos[0]!.bytes);

  await photo1.getByRole("button", { name: "Zoom image" }).click();
  const dialog = page.getByRole("dialog");
  const downloadAmpliada = dialog.getByRole("link", { name: "Download", exact: true });
  await expect(downloadAmpliada).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "04-foto-ampliada-com-baixar.png") });
  const [d2] = await Promise.all([page.waitForEvent("download"), downloadAmpliada.click()]);
  expect(d2.suggestedFilename()).toMatch(nameExpected);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const photo2 = bubble(page, "Foto 2");
  await photo2.hover();
  await photo2.getByRole("button", { name: "Message options" }).click();
  const item = page.getByRole("menuitem", { name: "Download", exact: true });
  await expect(item).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "05-menu-da-foto-com-baixar.png") });
  const [d3] = await Promise.all([page.waitForEvent("download"), item.click()]);
  expect(d3.suggestedFilename()).toMatch(
    new RegExp(`-${fotos[1]!.id.replace(/-/g, "").slice(0, 6)}\\.png$`),
  );
  expect(fs.readFileSync((await d3.path())!)).toEqual(fotos[1]!.bytes);
});

test("the PDF also has 'Download' in the menu, with the original name", async ({ page }) => {
  await openConversation(page);
  const pdf = bubble(page, "documento-teste-2.pdf");
  await pdf.scrollIntoViewIfNeeded();
  await pdf.hover();
  await pdf.getByRole("button", { name: "Message options" }).click();
  const item = page.getByRole("menuitem", { name: "Download", exact: true });
  await expect(item).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE, "06-menu-do-pdf-com-baixar.png") });
  const [d] = await Promise.all([page.waitForEvent("download"), item.click()]);
  expect(d.suggestedFilename()).toBe("documento-teste-2.pdf");
});
