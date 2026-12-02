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

const creds = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
) as E2ECreds;
const EVIDENCE = path.join(process.cwd(), "evidence", "busca-na-conversa");

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const SUFFIX = randomUUID().slice(0, 8);
const NAME = `Cliente busca A ${SUFFIX}`;
const NAME_B = `Cliente busca B ${SUFFIX}`;
const TERM = "boleto";

const MESSAGES = [
  { direcao: "inbound", texto: "Oi, bom dia" },
  { direcao: "inbound", texto: "Pode me mandar o boleto de novo?" },
  { direcao: "outbound", texto: "Claro! Segue o BOLETO atualizado" },
  { direcao: "inbound", texto: "Obrigado, até mais" },
] as const;
const MESSAGES_B = [{ direcao: "inbound", texto: "Recebi o boleto, obrigado" }] as const;

let orgId = "";
let channel = "";
const conversations: string[] = [];
const contacts: string[] = [];

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return (date as { id: string }).id;
}

async function conversationWith(
  name: string,
  messages: ReadonlyArray<{ direcao: "inbound" | "outbound"; texto: string }>,
): Promise<string> {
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
  contacts.push(contact);
  conversations.push(conversation);
  const base = Date.now() - messages.length * 1000;
  for (const [i, m] of messages.entries()) {
    await insert("messages", {
      organization_id: orgId,
      contact_id: contact,
      conversation_id: conversation,
      channel_session_id: channel,
      direction: m.direcao,
      type: "text",
      status: m.direcao === "inbound" ? "received" : "sent",
      body: m.texto,
      sent_at: new Date(base + i * 1000).toISOString(),
      external_id: `busca-${SUFFIX}-${randomUUID()}`,
    });
  }
  return conversation;
}

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.agent!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

const bubbles = (page: Page) => page.getByTestId("message-bubble");
const itemOfList = (page: Page, id: string) =>
  page.locator(`button[data-conversation-id="${id}"]`);

interface BubbleMeasurement {
  texto: string;
  marcada: boolean;
  anel: string | null;
  fundo: string;
  boxShadow: string;
}

function measureBubbles(page: Page): Promise<BubbleMeasurement[]> {
  return bubbles(page).evaluateAll((els) =>
    els.map((el) => {
      const cs = getComputedStyle(el);
      const parts = cs.boxShadow.split(/,(?![^(]*\))/).map((s) => s.trim());
      const anel = parts.find((p) => /\s0px 0px 0px 4px$/.test(p));
      return {
        texto: el.textContent ?? "",
        marcada: el.parentElement?.getAttribute("data-search-match") === "true",
        anel: anel ? anel.replace(/\s+0px 0px 0px 4px$/, "") : null,
        fundo: cs.backgroundColor,
        boxShadow: cs.boxShadow,
      };
    }),
  );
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
    waha_session_name: `busca-${SUFFIX}`,
    display_name: `Canal busca ${SUFFIX}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  await conversationWith(NAME, MESSAGES);
  await conversationWith(NAME_B, MESSAGES_B);
});

test.afterAll(async () => {
  if (conversations.length) await db.from("conversations").delete().in("id", conversations);
  if (contacts.length) await db.from("contacts").delete().in("id", contacts);
  if (channel) await db.from("channel_sessions").delete().eq("id", channel);
});

test.describe("search within the conversation", () => {
  test.describe.configure({ timeout: 180_000 });

  test("marks the right bubbles, Esc returns focus to the magnifying glass, and the search does not leak into another conversation", async ({
    page,
  }) => {
    const [conversationLocal, conversationB] = conversations as [string, string];
    await login(page);
    await page.goto(`/app/inbox?id=${conversationLocal}&filter=all`);
    await expect(bubbles(page)).toHaveCount(MESSAGES.length, { timeout: 30_000 });

    const lupa = page.getByRole("button", { name: "Search this conversation" });
    await expect(lupa).toHaveAttribute("aria-expanded", "false");
    const bar = await lupa.evaluate((b) => {
      const fileiras = () => {
        const boxes = [...(b.parentElement?.children ?? [])]
          .map((c) => c.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .sort((x, y) => x.top - y.top);
        let n = 0;
        let background = -Infinity;
        for (const r of boxes) {
          if (r.top >= background) n += 1;
          background = Math.max(r.top >= background ? r.bottom : background, r.bottom);
        }
        return n;
      };
      const withLupa = fileiras();
      const display = b.style.display;
      b.style.display = "none";
      const withoutLupa = fileiras();
      b.style.display = display;
      return { viewport: window.innerWidth, comLupa: withLupa, semLupa: withoutLupa };
    });
    console.info(`busca-na-conversa · fileiras da barra de ações: ${JSON.stringify(bar)}`);
    expect
      .soft(bar.comLupa, "a lupa fez a barra de ações ganhar uma fileira em 1280px")
      .toBe(bar.semLupa);

    await lupa.click();
    const field = page.getByRole("searchbox", { name: "Search loaded messages" });
    await expect(field).toBeVisible();
    await expect(field, "o campo abre com o foco").toBeFocused();
    await expect(lupa).toHaveAttribute("aria-expanded", "true");

    await field.fill(TERM);
    const counter = page
      .getByRole("status")
      .filter({ hasText: "Results in loaded messages" });
    await expect(counter).toHaveText(/Resultados nas mensagens carregadas:\s*2$/);
    await expect(page.locator('[data-search-match="true"]')).toHaveCount(2);

    const measurements = await measureBubbles(page);
    console.info(`busca-na-conversa · bolhas: ${JSON.stringify(measurements)}`);
    const withTerm = measurements.filter((m) => m.texto.toLocaleLowerCase().includes(TERM));
    const withoutTerm = measurements.filter((m) => !m.texto.toLocaleLowerCase().includes(TERM));
    expect(withTerm, "as 2 mensagens com o termo").toHaveLength(2);
    expect(withoutTerm, "as 2 mensagens sem o termo").toHaveLength(2);
    for (const m of withTerm) {
      expect(m.marcada, `marcada: "${m.texto}"`).toBe(true);
      expect(m.anel, `anel pintado em "${m.texto}" — box-shadow: ${m.boxShadow}`).not.toBeNull();
      expect(m.anel, `anel transparente em "${m.texto}"`).not.toMatch(/^rgba\(0, 0, 0, 0\)$/);
      expect(m.anel, `anel da cor do fundo em "${m.texto}" — não se vê`).not.toBe(m.fundo);
    }
    for (const m of withoutTerm) {
      expect(m.marcada, `não marcada: "${m.texto}"`).toBe(false);
      expect(m.anel, `sem anel em "${m.texto}" — box-shadow: ${m.boxShadow}`).toBeNull();
    }
    expect(new Set(withTerm.map((m) => m.fundo)).size, "anel sobre os dois fundos de bolha").toBe(
      2,
    );

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await page.screenshot({ path: path.join(EVIDENCE, "1-duas-bolhas-marcadas.png") });

    await field.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(counter).toHaveCount(0);
    await expect(page.locator('[data-search-match="true"]')).toHaveCount(0);
    await expect(lupa, "o Esc devolve o foco à lupa").toBeFocused();
    await expect(lupa).toHaveAttribute("aria-expanded", "false");

    await lupa.click();
    await field.fill(TERM);
    await expect(page.locator('[data-search-match="true"]')).toHaveCount(2);

    const searchOfList = page.getByLabel("Search conversations", { exact: true });
    await searchOfList.fill(NAME_B);
    await itemOfList(page, conversationB).click();
    await expect(itemOfList(page, conversationB)).toHaveAttribute("aria-current", "true");
    await expect(bubbles(page)).toHaveCount(MESSAGES_B.length, { timeout: 30_000 });
    await expect(bubbles(page).first()).toContainText(TERM);

    await expect(field, "o campo da busca sobreviveu à troca de conversa").toHaveCount(0);
    await expect(counter).toHaveCount(0);
    await expect(
      page.locator('[data-search-match="true"]'),
      "a conversa B tem o termo e ganhou a marca da busca feita em A",
    ).toHaveCount(0);
    const lupaB = page.getByRole("button", { name: "Search this conversation" });
    await expect(lupaB).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({ path: path.join(EVIDENCE, "2-outra-conversa-sem-busca.png") });

    await lupaB.click();
    await expect(field).toHaveValue("");
  });
});

test.describe("ask the collection in the conversation panel", () => {
  test.describe.configure({ timeout: 180_000 });

  test("the box responds with the collection diagnosis, never with the generic error", async ({
    page,
  }) => {
    const [conversationLocal] = conversations as [string];
    await login(page);
    await page.goto(`/app/inbox?id=${conversationLocal}&filter=all`);
    await expect(bubbles(page)).toHaveCount(MESSAGES.length, { timeout: 30_000 });

    const box = page.getByTestId("inbox-acervo");
    await box.scrollIntoViewIfNeeded();
    await expect(box).toBeVisible();

    const { count, error } = await db
      .from("ai_knowledge_sources")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .eq("is_active", true);
    if (error) throw new Error(`fontes ativas: ${error.message}`);
    console.info(`busca-na-conversa · acervo: fontes ativas na organização = ${count}`);

    await page.getByTestId("acervo-pergunta").fill("qual o prazo de entrega?");
    await page.getByTestId("acervo-buscar").click();

    if (count === 0) {
      await expect(page.getByTestId("acervo-motivo")).toHaveText(
        "This library doesn't have published material yet.",
        {
          timeout: 30_000,
        },
      );
    } else {
      await expect(
        page
          .getByTestId("acervo-erro")
          .or(page.getByTestId("acervo-motivo"))
          .or(page.getByTestId("acervo-trechos"))
          .first(),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        page.getByTestId("acervo-erro").filter({ hasText: "I couldn't query the library." }),
      ).toHaveCount(0);
    }

    fs.mkdirSync(EVIDENCE, { recursive: true });
    await box.screenshot({ path: path.join(EVIDENCE, "3-acervo-na-conversa.png") });
  });
});
