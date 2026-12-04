import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/inbox-selecionada-no-escuro");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PREFIX = "Selecionada no Escuro E2E";
const NAME_OF_CONTACT = `${PREFIX} ${Date.now()}`;
const MESSAGE = "Oi, ainda tem disponível?";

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

function measure(el: Element): { contraste: number; fundo: [number, number, number] } {
  const rgba = (s: string) => {
    const n = s.match(/[\d.]+/g)!.map(Number);
    return { r: n[0]!, g: n[1]!, b: n[2]!, a: n[3] ?? 1 };
  };
  const camadas: Array<{ r: number; g: number; b: number; a: number }> = [];
  for (let inValue: Element | null = el; inValue; inValue = inValue.parentElement) {
    const c = rgba(getComputedStyle(inValue).backgroundColor);
    if (c.a > 0) camadas.push(c);
    if (c.a >= 1) break;
  }
  let background = { r: 255, g: 255, b: 255 };
  for (const c of camadas.reverse()) {
    background = { r: c.r * c.a + background.r * (1 - c.a), g: c.g * c.a + background.g * (1 - c.a), b: c.b * c.a + background.b * (1 - c.a) };
  }
  const text = rgba(getComputedStyle(el).color);
  const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
    const f = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const [a, b] = [lum(text), lum(background)].sort((x, y) => y - x);
  return { contraste: (a! + 0.05) / (b! + 0.05), fundo: [background.r, background.g, background.b].map(Math.round) as [number, number, number] };
}

test.describe("Inbox — selected conversation is readable in dark theme", () => {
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
          waha_session_name: `e2e-selecionada-no-escuro-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessionId = (date as { id: string }).id;
    }

    const now = new Date().toISOString();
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
        last_message_at: now,
        last_inbound_at: now,
        last_message_preview: MESSAGE,
      })
      .select("id")
      .single();
    if (errorConversation) throw new Error(`conversations: ${errorConversation.message}`);
    conversationId = (conversation as { id: string }).id;

    const { error } = await admin.from("messages").insert({
      organization_id: creds.org_id,
      conversation_id: conversationId,
      channel_session_id: sessionId,
      contact_id: contactId,
      direction: "inbound",
      status: "received",
      sent_via: "external_device",
      type: "text",
      body: MESSAGE,
      sent_at: now,
    });
    if (error) throw new Error(`messages: ${error.message}`);
  });

  test.afterAll(async () => {
    await clean();
  });

  test("in dark theme, name and preview of open conversation have contrast ≥ 4.5, also marked in batch", async ({ page }) => {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem("deskcomm-theme", "dark");
      } catch {
        /* without storage the test fails in the poll below, which is what should happen */
      }
    });
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/inbox?filter=all&id=${conversationId}`);

    const row = page.locator(`[data-conversation-id="${conversationId}"]`);
    await expect(row).toHaveAttribute("aria-current", "true", { timeout: 60_000 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.getAttribute("data-theme")))
      .toBe("dark");
    const name = row.getByText(NAME_OF_CONTACT, { exact: true });
    const preview = row.locator("p", { hasText: MESSAGE });
    await expect(name).toBeVisible();
    await expect(preview).toBeVisible();

    const measurements: string[] = [];
    const require = async (label: string, target: typeof name) => {
      let last = 0;
      await expect
        .poll(async () => (last = (await target.evaluate(measure)).contraste), { message: label })
        .toBeGreaterThanOrEqual(4.5);
      measurements.push(`${label}: ${last.toFixed(2)}`);
    };
    await require("aberta, nome", name);
    await require("aberta, prévia", preview);

    await expect(page.getByText(MESSAGE, { exact: true })).toHaveCount(2, { timeout: 60_000 });
    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "01-selecionada-no-escuro.png"), animations: "disabled" });

    const box = page.getByTestId(`selecao-em-lote-${conversationId}`);
    await box.click();
    await expect(box).toHaveAttribute("aria-checked", "true");
    await require("aberta+marcada, nome", name);
    await require("aberta+marcada, prévia", preview);

    const wrapper = row.locator("xpath=..");
    const sameBackground = async (label: string) => {
      let pair = "";
      await expect
        .poll(
          async () => {
            const [p, w] = [(await preview.evaluate(measure)).fundo, (await wrapper.evaluate(measure)).fundo];
            return (pair = `prévia ${p.join(",")} / wrapper ${w.join(",")}`);
          },
          { message: `${label}: o fundo atrás da prévia tem de ser o do wrapper` },
        )
        .toMatch(/^prévia (\S+) \/ wrapper \1$/);
      measurements.push(`${label}: ${pair}`);
    };
    await row.hover();
    await sameBackground("aberta+marcada, hover");
    await require("aberta+marcada, hover, prévia", preview);
    await page.mouse.move(0, 0);
    await page.keyboard.press("Tab");
    await expect(row).toBeFocused();
    await sameBackground("aberta+marcada, foco");
    expect(await row.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");

    await page.screenshot({ path: path.join(EVIDENCE, "02-aberta-e-marcada-com-foco.png"), animations: "disabled" });
    fs.writeFileSync(path.join(EVIDENCE, "01-contraste.txt"), measurements.join("\n") + "\n");
  });
});
