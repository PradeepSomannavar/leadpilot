import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { loadEnvLocal } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";
import { expect, test, type Page } from "./helpers/test";

const env = loadEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const EVIDENCE = path.join(process.cwd(), "evidence", "contadores-no-menu");
const WAIT = 60_000;

const CONTACT = "Quirino Contador-do-Menu";
const TITULO_OF_CASE = "Contador do menu — caso de teste";
const SESSION = "aaaaaaaa-e2e0-4000-8000-00000000ab21";

let orgId = "";
let conversationId = "";
let caseId = "";

async function clean(): Promise<void> {
  if (!orgId) return;
  await admin.from("agent_cases").delete().eq("organization_id", orgId).eq("title", TITULO_OF_CASE);
  const { data: date } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", orgId)
    .eq("display_name", CONTACT);
  for (const c of date ?? []) {
    const id = (c as { id: string }).id;
    await admin.from("conversations").delete().eq("organization_id", orgId).eq("contact_id", id);
    await admin.from("contacts").delete().eq("organization_id", orgId).eq("id", id);
  }
  await admin.from("channel_sessions").delete().eq("organization_id", orgId).eq("id", SESSION);
}

async function seed(): Promise<void> {
  await clean();
  const { error: eSess } = await admin.from("channel_sessions").insert({
    id: SESSION,
    organization_id: orgId,
    waha_session_name: `contadores-do-menu-${Date.now()}`,
    webhook_secret_encrypted: "\\x00",
    status: "WORKING",
  });
  if (eSess) throw new Error(`fixture de canal falhou: ${eSess.message}`);

  const { data: ct, error: eCt } = await admin
    .from("contacts")
    .insert({ organization_id: orgId, display_name: CONTACT })
    .select("id")
    .single();
  if (eCt) throw new Error(`fixture de contato falhou: ${eCt.message}`);

  const now = new Date().toISOString();
  const { data: conv, error: eConv } = await admin
    .from("conversations")
    .insert({
      organization_id: orgId,
      contact_id: (ct as { id: string }).id,
      channel_session_id: SESSION,
      status: "open",
      assigned_to_user_id: null,
      bot_silenced_until: "infinity",
      last_inbound_at: now,
      last_message_at: now,
      last_message_preview: "mensagem de teste",
    })
    .select("id")
    .single();
  if (eConv) throw new Error(`fixture de conversa falhou: ${eConv.message}`);
  conversationId = (conv as { id: string }).id;
}

async function openCase(): Promise<void> {
  const { data: date, error } = await admin
    .from("agent_cases")
    .insert({
      organization_id: orgId,
      conversation_id: conversationId,
      status: "awaiting_human",
      title: TITULO_OF_CASE,
      summary: "O cliente pergunta o prazo de entrega.",
      blocker: "A IA não sabe a transportadora do pedido.",
    })
    .select("id")
    .single();
  if (error) throw new Error(`fixture de caso falhou: ${error.message}`);
  caseId = (date as { id: string }).id;
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
const itemOfMenu = (page: Page, href: string) => sidebar(page).locator(`a[href="${href}"]`);

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`) });
}

async function casesWaitingInScreen(page: Page): Promise<number> {
  return page.getByTestId("case-item").filter({ hasText: "Waiting for you" }).count();
}

async function openCases(page: Page, caseVisible: boolean): Promise<void> {
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto("/app/ai/cases");
    try {
      await expect(page.getByRole("tab", { name: /^Abertos \(\d+\)$/ })).toBeVisible({ timeout: 20_000 });
      const target = page.getByTestId("case-item").filter({ hasText: TITULO_OF_CASE });
      await expect(target).toHaveCount(caseVisible ? 1 : 0, { timeout: 20_000 });
      return;
    } catch (errorLocal) {
      last = errorLocal instanceof Error ? errorLocal.message : String(errorLocal);
    }
  }
  throw new Error(`a lista de Casos não chegou ao estado esperado em 3 tentativas — ${last}`);
}

function writeMeasurements(name: string, measurements: Record<string, unknown>): void {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, `${name}.json`), `${JSON.stringify(measurements, null, 2)}\n`);
}

async function slackOfMenu(page: Page): Promise<number> {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
    const cs = getComputedStyle(nav);
    const endOfBox =
      nav.getBoundingClientRect().bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth);
    const children = [...nav.children].map((c) => c.getBoundingClientRect().bottom);
    return Math.round(endOfBox - Math.max(...children));
  });
}

async function measureBadge(page: Page, href: string, testId: string, neighbor: string) {
  return page.evaluate(
    ({ href, testId, vizinho: neighbor }) => {
      const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
      const link = nav.querySelector(`a[href="${href}"]`)!;
      const badge = link.querySelector(`[data-testid="${testId}"]`)!;
      const other = nav.querySelector(`a[href="${neighbor}"]`)!;
      const l = link.getBoundingClientRect();
      const s = badge.getBoundingClientRect();
      const o = other.getBoundingClientRect();
      return {
        dentro: s.left >= l.left && s.right <= l.right + 0.5 && s.top >= l.top && s.bottom <= l.bottom + 0.5,
        alturaDoItem: Math.round(l.height),
        alturaDoVizinho: Math.round(o.height),
        fundo: getComputedStyle(badge).backgroundColor,
      };
    },
    { href, testId, vizinho: neighbor },
  );
}

test.describe("menu counters", () => {
  test.describe.configure({ mode: "serial", timeout: 240_000 });

  test.beforeAll(async () => {
    orgId = (readCredentials() as unknown as { org_id: string }).org_id;
    await seed();
  });

  test.afterAll(async () => {
    await clean();
  });

  test("Cases shows how many are waiting for a person — the same number as on the screen, and tracks the case", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsAdmin(page, readCredentials());

    await openCases(page, false);
    const before = await casesWaitingInScreen(page);
    const badgeOfCases = itemOfMenu(page, "/app/ai/cases").getByTestId("contador-de-casos");
    if (before === 0) await expect(badgeOfCases, "zero não desenha nada").toHaveCount(0);
    else await expect(badgeOfCases).toHaveText(String(before), { timeout: WAIT });

    await openCase();
    await openCases(page, true);
    const withCase = await casesWaitingInScreen(page);
    expect(withCase, "o caso semeado entra na lista como esperando uma pessoa").toBe(before + 1);
    await expect(badgeOfCases).toHaveText(String(withCase), { timeout: WAIT });

    const m = await measureBadge(page, "/app/ai/cases", "contador-de-casos", "/app/ai/agents");
    expect(m.dentro, "o selo precisa morar dentro do item de Casos").toBe(true);
    expect(m.alturaDoItem, "o selo não pode quebrar a linha do item").toBe(m.alturaDoVizinho);
    expect(m.fundo, "o selo precisa ter fundo próprio para ser lido").not.toBe("rgba(0, 0, 0, 0)");
    await capture(page, "01-casos-com-contador");
    writeMeasurements("medidas-casos", {
      viewport: "1280x900",
      casos_esperando_antes: before,
      casos_esperando_com_o_caso: withCase,
      selo: m,
      folga_do_menu_px: await slackOfMenu(page),
      menu_rola: await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Navegação principal"]')!;
        return nav.scrollHeight > Math.round(nav.getBoundingClientRect().height) + 1;
      }),
    });

    const { error } = await admin
      .from("agent_cases")
      .update({ status: "resolved", closed_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("id", caseId);
    if (error) throw new Error(`fechar o caso falhou: ${error.message}`);
    await openCases(page, false);
    const after = await casesWaitingInScreen(page);
    expect(after).toBe(before);
    if (after === 0) await expect(badgeOfCases, "zero não desenha nada").toHaveCount(0, { timeout: WAIT });
    else await expect(badgeOfCases).toHaveText(String(after), { timeout: WAIT });
    await capture(page, "02-casos-depois-de-fechar");
  });

  test("Inbox shows how many conversations are waiting for a person — the same number as in the Queue tab", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsAdmin(page, readCredentials());

    await page.goto("/app/inbox");
    await expect(page.getByText(CONTACT).first()).toBeVisible({ timeout: WAIT });

    const tabQueue = page.getByRole("tab", { name: /^Fila/ }).first();
    await expect(tabQueue).toHaveText(/^Fila\s*\d+$/, { timeout: WAIT });
    const inTab = Number((await tabQueue.textContent())!.replace(/\D/g, ""));
    expect(inTab, "a conversa escalada semeada está na Fila").toBeGreaterThan(0);

    const badgeOfQueue = itemOfMenu(page, "/app/inbox").getByTestId("contador-da-fila");
    await expect(badgeOfQueue).toHaveText(String(inTab), { timeout: WAIT });

    const m = await measureBadge(page, "/app/inbox", "contador-da-fila", "/app/radar");
    expect(m.dentro, "o selo precisa morar dentro do item de Inbox").toBe(true);
    expect(m.alturaDoItem, "o selo não pode quebrar a linha do item").toBe(m.alturaDoVizinho);
    await capture(page, "03-inbox-com-contador-da-fila");
    writeMeasurements("medidas-fila", { viewport: "1280x900", fila_na_aba: inTab, selo: m });

    const { error } = await admin
      .from("conversations")
      .delete()
      .eq("organization_id", orgId)
      .eq("id", conversationId);
    if (error) throw new Error(`tirar a conversa da fila falhou: ${error.message}`);

    await page.reload();
    await expect(tabQueue).toBeVisible({ timeout: WAIT });
    const after = inTab - 1;
    if (after === 0) {
      await expect(tabQueue).toHaveText(/^Fila$/, { timeout: WAIT });
      await expect(badgeOfQueue, "zero não desenha nada").toHaveCount(0, { timeout: WAIT });
    } else {
      await expect(tabQueue).toHaveText(new RegExp(`^Fila\\s*${after}$`), { timeout: WAIT });
      await expect(badgeOfQueue).toHaveText(String(after), { timeout: WAIT });
    }
    await capture(page, "04-inbox-depois-de-sair-da-fila");
  });
});
