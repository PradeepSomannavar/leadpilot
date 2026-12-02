import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/inbox-anuncio-de-origem");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const PREFIX = "Anuncio de Origem E2E";
const NAME_OF_CONTACT = `${PREFIX} ${Date.now()}`;
const MINIATURA = "https://scontent.e2e-anuncio.test/lavadora.svg";
const MINIATURA_B = "https://scontent.e2e-anuncio.test/protetor.svg";
const AD = {
  titulo: "FRETE GRÁTIS",
  texto: "Lavadora de alta pressão: lave o carro com a sua mangueira. Pague na entrega.",
  ad_id: "120200000000000001",
  url: "https://fb.me/lavadora-e2e",
  miniatura: MINIATURA,
};
const AD_B = {
  titulo: "ENTREGA RÁPIDA",
  texto: "Protetor solar para carro: proteja o painel do sol.",
  ad_id: "120200000000000002",
  url: "https://fb.me/protetor-e2e",
  miniatura: MINIATURA_B,
};
const FIRST = "Oi, qual é o preço?";
const SECOND = "E o protetor, quanto custa?";

let creds: Creds;
let conversationId = "";

const svg = (color: string, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="${color}"/>` +
  `<text x="60" y="68" font-size="22" text-anchor="middle" fill="#fff" font-family="sans-serif">${label}</text></svg>`;

async function serveMiniaturas(page: Page): Promise<void> {
  await page.route("https://scontent.e2e-anuncio.test/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: route.request().url().includes("protetor") ? svg("#c2410c", "PROTETOR") : svg("#1d4ed8", "LAVADORA"),
    }),
  );
}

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

test.describe("Inbox — the ad that brought the person appears in the conversation and on the panel", () => {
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
          waha_session_name: `e2e-anuncio-de-origem-${Date.now()}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessionId = (date as { id: string }).id;
    }

    const t0 = Date.now() - 60_000;
    const { data: contact, error: errorContact } = await admin
      .from("contacts")
      .insert({
        organization_id: creds.org_id,
        display_name: NAME_OF_CONTACT,
        phone_number: `+55119${String(Date.now()).slice(-8)}`,
        source: "meta_ads",
        source_metadata: {
          ad_platform: "meta_ads",
          ad_source_id: "clique-e2e",
          ad_id: AD.ad_id,
          ad_title: AD.titulo,
          ad_body: AD.texto,
          ad_source_url: AD.url,
          ad_thumbnail_url: MINIATURA,
          ad_raw: { source_type: "ad" },
          ad_captured_at: new Date(t0).toISOString(),
        },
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
        last_message_at: new Date(t0 + 2000).toISOString(),
        last_inbound_at: new Date(t0 + 2000).toISOString(),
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
      direction: "inbound",
      status: "received",
      sent_via: "external_device",
      type: "text",
    };
    const rows = [
      { ...base, body: FIRST, metadata: { anuncio: AD }, sent_at: new Date(t0).toISOString(), created_at: new Date(t0).toISOString() },
      { ...base, body: SECOND, metadata: { anuncio: AD_B }, sent_at: new Date(t0 + 2000).toISOString(), created_at: new Date(t0 + 2000).toISOString() },
    ];
    for (const row of rows) {
      const { error } = await admin.from("messages").insert(row);
      if (error) throw new Error(`messages (${row.body}): ${error.message}`);
    }
  });

  test.afterAll(async () => {
    await clean();
  });

  test("the click bubble shows the ad, and the panel says the original and the most recent", async ({ page }) => {
    await serveMiniaturas(page);
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto(`/app/inbox/${conversationId}`);
    await expect(page.getByText(FIRST, { exact: true })).toBeVisible({ timeout: 60_000 });

    const bubble = (text: string) => page.getByTestId("message-bubble").filter({ hasText: text });
    const card = bubble(FIRST).getByTestId("anuncio-card");
    await expect(card).toContainText(AD.titulo);
    await expect(card.getByRole("link", { name: /Ver an[uú]ncio/ })).toHaveAttribute("href", AD.url);
    await expect
      .poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expect(bubble(SECOND).getByTestId("anuncio-card")).toContainText(AD_B.titulo);

    const panel = page.getByTestId("inbox-anuncio");
    await expect(panel).toContainText(/Anúncio de origem|Anuncio de origen/);
    const cards = panel.getByTestId("anuncio-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0)).toContainText(AD.texto);
    await expect(panel).toContainText(/Voltou por outro anúncio|Volvió por otro anuncio/);
    await expect(cards.nth(1)).toContainText(AD_B.texto);

    const boxOfPanel = await panel.boundingBox();
    for (const c of await cards.all()) {
      const box = await c.boundingBox();
      expect(box && boxOfPanel && box.x + box.width <= boxOfPanel.x + boxOfPanel.width + 1).toBeTruthy();
    }

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "01-anuncio-na-bolha-e-no-painel.png"), animations: "disabled" });
  });
});
