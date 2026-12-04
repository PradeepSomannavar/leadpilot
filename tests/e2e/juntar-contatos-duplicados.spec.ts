import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/juntar-contatos");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;

const SUFFIX = `${Date.now()}`.slice(-7);
const LOCAL_8 = `9${SUFFIX}`;
const PHONE_12 = `+5531${LOCAL_8}`;
const PHONE_13 = `+55319${LOCAL_8}`;

const NAME_MAIN = `Duplicado Fica ${SUFFIX}`;
const NAME_ABSORBED = `Duplicado Absorvido ${SUFFIX}`;

const NAME_SORRISO = "Clínica Exemplo Sorriso";
const NAME_SORRISO_B = "Exemplo Sorriso Clínica Dental";
const PHONE_SORRISO = `+5531${`7${SUFFIX}`}`;
const PHONE_SORRISO_B = `+5531${`6${SUFFIX}`}`;

let idMain = "";
let idAbsorbed = "";
let idSorriso = "";
let idSorrisoB = "";
let sessionId = "";
let sessionB = "";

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

function groupOfRun(page: Page, dialog: Locator): Locator {
  return dialog
    .locator("div")
    .filter({ hasText: NAME_MAIN })
    .filter({ has: page.getByRole("button", { name: /^juntar$/i }) })
    .last();
}

async function countBy(table: string, column: string, contactId: string): Promise<number> {
  const { count, error } = await admin
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq(column, contactId);
  if (error) throw new Error(`contagem ${table}.${column}: ${error.message}`);
  return count ?? 0;
}

async function countMessagesOfContact(contactId: string): Promise<number> {
  return countBy("messages", "contact_id", contactId);
}

async function createContact(name: string, phone: string): Promise<string> {
  const { data: date, error } = await admin
    .from("contacts")
    .insert({
      organization_id: creds.org_id,
      display_name: name,
      name: name,
      phone_number: phone,
    })
    .select("id")
    .single();
  if (error) throw new Error(`contato ${name}: ${error.message}`);
  return (date as { id: string }).id;
}

async function createConversationWith(
  contactId: string,
  quantas: number,
  session: string = sessionId,
): Promise<string> {
  const { data: date, error } = await admin
    .from("conversations")
    .insert({
      organization_id: creds.org_id,
      contact_id: contactId,
      channel_session_id: session,
      status: "open",
    })
    .select("id")
    .single();
  if (error) throw new Error(`conversa de ${contactId}: ${error.message}`);
  const conversationId = (date as { id: string }).id;
  for (let i = 0; i < quantas; i++) {
    const { error: errorMsg } = await admin.from("messages").insert({
      organization_id: creds.org_id,
      conversation_id: conversationId,
      channel_session_id: session,
      contact_id: contactId,
      direction: "inbound",
      type: "text",
      body: `mensagem ${i + 1} de ${contactId.slice(0, 8)}`,
      external_id: `e2e-merge-${SUFFIX}-${contactId.slice(0, 8)}-${i}`,
      status: "delivered",
    });
    if (errorMsg) throw new Error(`mensagem: ${errorMsg.message}`);
  }
  return conversationId;
}

async function cleanFixtures(): Promise<void> {
  const { data: date } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("display_name", "Duplicado %");
  const { data: similar } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", creds.org_id)
    .in("display_name", [NAME_SORRISO, NAME_SORRISO_B]);
  const ids = [
    ...new Set([
      ...((date ?? []) as { id: string }[]).map((c) => c.id),
      ...((similar ?? []) as { id: string }[]).map((c) => c.id),
    ]),
  ];
  if (ids.length === 0) return;

  await admin.from("merge_queue").delete().eq("organization_id", creds.org_id).overlaps("candidates", ids);

  const { data: conversations } = await admin.from("conversations").select("id").in("contact_id", ids);
  const idsConversation = ((conversations ?? []) as { id: string }[]).map((c) => c.id);
  if (idsConversation.length > 0) {
    await admin.from("messages").delete().in("conversation_id", idsConversation);
    await admin.from("conversations").delete().in("id", idsConversation);
  }
  await admin.from("messages").delete().in("contact_id", ids);
  await admin.from("contacts").update({ is_merged_into: null }).in("id", ids);
  await admin.from("contacts").delete().in("id", ids);
}

async function callSuggestionByName(enabled: boolean): Promise<void> {
  const { data: date, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", creds.org_id)
    .maybeSingle();
  if (error) throw new Error(`organizations.settings: ${error.message}`);
  const settings = ((date as { settings?: unknown } | null)?.settings ?? {}) as Record<string, unknown>;
  const crm = (settings.crm ?? {}) as Record<string, unknown>;
  const { error: errorWrite } = await admin
    .from("organizations")
    .update({ settings: { ...settings, crm: { ...crm, duplicados_por_nome: enabled } } })
    .eq("id", creds.org_id);
  if (errorWrite) throw new Error(`organizations.settings (gravar): ${errorWrite.message}`);
}

let suggestionByNameBefore = false;

test.describe("Duplicate contacts — merge from the screen", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    if (!fs.existsSync(CREDS_PATH)) {
      execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    }
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    const { data: orgBefore } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", creds.org_id)
      .maybeSingle();
    const settingsBefore = ((orgBefore as { settings?: unknown } | null)?.settings ?? {}) as Record<string, unknown>;
    suggestionByNameBefore = ((settingsBefore.crm ?? {}) as Record<string, unknown>).duplicados_por_nome === true;
    await callSuggestionByName(true);
    await cleanFixtures();

    const { data: sessionExisting } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", creds.org_id)
      .limit(1)
      .maybeSingle();
    sessionId = (sessionExisting as { id: string } | null)?.id ?? "";
    if (!sessionId) {
      const { data: date, error } = await admin
        .from("channel_sessions")
        .insert({
          organization_id: creds.org_id,
          waha_session_name: `e2e-merge-${SUFFIX}`,
          webhook_secret_encrypted: "e2e",
        })
        .select("id")
        .single();
      if (error) throw new Error(`channel_sessions: ${error.message}`);
      sessionId = (date as { id: string }).id;
    }

    const { data: sessionOfB, error: errorSessionB } = await admin
      .from("channel_sessions")
      .insert({
        organization_id: creds.org_id,
        waha_session_name: `e2e-merge-${SUFFIX}-b`,
        webhook_secret_encrypted: "e2e",
      })
      .select("id")
      .single();
    if (errorSessionB) throw new Error(`channel_sessions B: ${errorSessionB.message}`);
    sessionB = (sessionOfB as { id: string }).id;

    idMain = await createContact(NAME_MAIN, PHONE_13);
    idAbsorbed = await createContact(NAME_ABSORBED, PHONE_12);
    await createConversationWith(idMain, 2);
    await createConversationWith(idAbsorbed, 3);

    idSorriso = await createContact(NAME_SORRISO, PHONE_SORRISO);
    idSorrisoB = await createContact(NAME_SORRISO_B, PHONE_SORRISO_B);
    await createConversationWith(idSorriso, 1, sessionId);
    await createConversationWith(idSorrisoB, 1, sessionB);

    await admin
      .from("contacts")
      .update({ last_activity_at: new Date().toISOString() })
      .eq("id", idMain);
    await admin
      .from("contacts")
      .update({ last_activity_at: new Date(Date.now() - 86_400_000).toISOString() })
      .eq("id", idAbsorbed);
  });

  test.afterAll(async () => {
    await cleanFixtures();
    await callSuggestionByName(suggestionByNameBefore);
  });

  test("the port exists on the contact screen and shows the two records side by side", async ({
    page,
  }) => {
    const errorsOfConsole: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errorsOfConsole.push(m.text());
    });

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");

    const button = page.getByRole("button", { name: /duplicados/i });
    await expect(button).toBeVisible({ timeout: 20_000 });
    expect(await button.count(), "a porta é UMA, não duas").toBe(1);

    await button.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(/contatos duplicados/i).first()).toBeVisible();

    const cardMain = dialog.getByText(NAME_MAIN, { exact: false });
    const cardAbsorbed = dialog.getByText(NAME_ABSORBED, { exact: false });
    await expect(cardMain).toBeVisible({ timeout: 20_000 });
    await expect(cardAbsorbed).toBeVisible();

    const group = groupOfRun(page, dialog);
    await expect(group.getByText(/mesmo telefone/i)).toBeVisible();

    const radios = group.locator('input[type="radio"]');
    expect(await radios.count(), "um rádio por cadastro do grupo").toBe(2);
    const tagged = await radios.evaluateAll(
      (els) => els.filter((e) => (e as HTMLInputElement).checked).length,
    );
    expect(tagged, "exatamente um cadastro nasce escolhido").toBe(1);

    await expect(group.getByText(/este fica/i)).toHaveCount(1);
    await expect(group.getByText(/ser[áa] absorvido/i)).toHaveCount(1);

    await expect(dialog.getByText(/n[ãa]o h[áa] como desfazer/i)).toBeVisible();

    await capture(page, "01-dialogo-duplicados");

    const transbordo = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(transbordo, "a tela não rola na horizontal").toBeLessThanOrEqual(0);

    const inesperados = errorsOfConsole.filter(
      (e) => !/favicon|ResizeObserver|Download the React DevTools/i.test(e),
    );
    expect(inesperados, `erros de console: ${inesperados.join(" | ")}`).toEqual([]);
  });

  test("The choice of who stays is up to the operator — changing the radio changes the label", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(NAME_ABSORBED, { exact: false })).toBeVisible({
      timeout: 20_000,
    });

    const cardOfAbsorbed = dialog.locator("label").filter({ hasText: NAME_ABSORBED });
    const radioOfAbsorbed = cardOfAbsorbed.locator('input[type="radio"]');
    expect(
      await radioOfAbsorbed.evaluate((e) => (e as HTMLInputElement).checked),
      "o sugerido é o de atividade mais recente, não este",
    ).toBe(false);

    await radioOfAbsorbed.check();
    expect(await radioOfAbsorbed.evaluate((e) => (e as HTMLInputElement).checked)).toBe(true);
    await expect(cardOfAbsorbed.getByText(/este fica/i)).toBeVisible();

    const cardOfMain = dialog.locator("label").filter({ hasText: NAME_MAIN });
    await cardOfMain.locator('input[type="radio"]').check();
    await expect(cardOfMain.getByText(/este fica/i)).toBeVisible();
    await capture(page, "02-troca-de-principal");
  });

  test("merging requires explicit confirmation — giving up doesn't merge anything", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(NAME_MAIN, { exact: false })).toBeVisible({
      timeout: 20_000,
    });

    const group = groupOfRun(page, dialog);
    await group.getByRole("button", { name: /^juntar$/i }).click();

    const confirmation = page.getByRole("alertdialog");
    await expect(
      confirmation,
      "a única ação sem desfazer do produto não pode acontecer em um clique",
    ).toBeVisible({ timeout: 10_000 });
    await expect(confirmation.getByText(NAME_MAIN, { exact: false })).toBeVisible();
    await expect(confirmation.getByText(/n[ãa]o h[áa] como desfazer/i)).toBeVisible();
    await capture(page, "03-confirmacao");

    await confirmation.getByRole("button", { name: /cancelar/i }).click();
    await expect(confirmation).toBeHidden({ timeout: 10_000 });

    const { data: date } = await admin
      .from("contacts")
      .select("is_merged_into")
      .eq("id", idAbsorbed)
      .single();
    expect(
      (date as { is_merged_into: string | null }).is_merged_into,
      "cancelar deixou o cadastro intacto",
    ).toBeNull();
  });

  test("agent does not merge: the request is refused and the bank does not change", async ({ page }) => {
    await login(page, creds.users.agent!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(NAME_MAIN, { exact: false })).toBeVisible({
      timeout: 20_000,
    });

    const group = groupOfRun(page, dialog);
    const join = group.getByRole("button", { name: /^juntar$/i });

    const offered = await join.count();
    // eslint-disable-next-line no-console
    console.log(`[quem-nao-pode] botão "Juntar" oferecido ao agent: ${offered}`);
    if (offered > 0) {
      const response = page.waitForResponse(
        (r) => r.url().includes("/api/v1/contacts/merge") && r.request().method() === "POST",
      );
      await join.click();
      const confirmation = page.getByRole("alertdialog");
      if (await confirmation.isVisible().catch(() => false)) {
        await confirmation.getByRole("button", { name: /juntar|confirmar/i }).click();
      }
      const r = await response;
      expect(r.status(), "agent não é gerente — a fusão tem de ser recusada").toBe(403);
      await capture(page, "04-agent-recusado");
    }

    const { data: date } = await admin
      .from("contacts")
      .select("is_merged_into")
      .eq("id", idAbsorbed)
      .single();
    expect(
      (date as { is_merged_into: string | null }).is_merged_into,
      "a recusa não pode ter mesclado nada",
    ).toBeNull();
  });

  test("'They are not the same company' removes the pair from the section, and it does not return when reopened", async ({
    page,
  }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Similar — check")).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(NAME_SORRISO, { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(NAME_SORRISO_B, { exact: true }).first()).toBeVisible();

    const card = dialog
      .locator("div")
      .filter({ hasText: NAME_SORRISO })
      .filter({ has: page.getByRole("button", { name: "Not the same company" }) })
      .last();
    await card.getByRole("button", { name: "Not the same company" }).click();
    await expect(page.getByText("Suggestion dismissed.")).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByText(NAME_SORRISO, { exact: true })).toHaveCount(0);

    const { data: queues } = await admin
      .from("merge_queue")
      .select("status, reason")
      .eq("organization_id", creds.org_id)
      .overlaps("candidates", [idSorriso, idSorrisoB]);
    expect(queues ?? []).toHaveLength(1);
    expect((queues ?? [])[0]).toMatchObject({ status: "discarded", reason: "nao_sao_a_mesma" });

    await page.reload();
    const listReread = page.waitForResponse(
      (r) => r.url().includes("/api/v1/contacts/duplicates") && r.request().method() === "GET",
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: /duplicados/i }).click();
    expect((await listReread).ok()).toBe(true);
    await expect(dialog).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(NAME_SORRISO, { exact: true })).toHaveCount(0);
    await capture(page, "07-parecido-dispensado");

    await admin
      .from("merge_queue")
      .delete()
      .eq("organization_id", creds.org_id)
      .overlaps("candidates", [idSorriso, idSorrisoB]);
  });

  test("join with another chip: the similar pair joins through the chip, and the two conversations stay with whoever stayed", async ({
    page,
  }) => {
    expect(await countBy("conversations", "contact_id", idSorriso), "fixture: A tem 1 conversa").toBe(1);
    expect(await countBy("conversations", "contact_id", idSorrisoB), "fixture: B tem 1 conversa").toBe(1);

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Similar — check")).toBeVisible({ timeout: 20_000 });
    await expect(dialog.getByText(NAME_SORRISO, { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(NAME_SORRISO_B, { exact: true }).first()).toBeVisible();
    await capture(page, "08-parecidos-confira");
    await page.keyboard.press("Escape");

    await page.goto(`/app/contacts/${idSorriso}`);
    await page.getByTestId("juntar-com-outra-ficha").click();
    const dialogOfJoin = page.getByRole("dialog");
    await dialogOfJoin
      .getByPlaceholder(/nome ou telefone/i)
      .fill("Sorriso");
    const candidate = dialogOfJoin.locator("li").filter({ hasText: NAME_SORRISO_B });
    await expect(candidate).toBeVisible({ timeout: 20_000 });
    await candidate.getByRole("button", { name: /comparar/i }).click();
    await expect(dialogOfJoin.getByTestId("comparacao-de-fichas")).toBeVisible({
      timeout: 20_000,
    });
    await capture(page, "09-comparacao-na-ficha");

    await dialogOfJoin.getByRole("button", { name: /^juntar$/i }).click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation.getByText(NAME_SORRISO, { exact: false }).first()).toBeVisible();
    await expect(confirmation.getByText(NAME_SORRISO_B, { exact: false }).first()).toBeVisible();
    await expect(confirmation.getByText(/n[ãa]o h[áa] como desfazer/i)).toBeVisible();
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/contacts/merge") && r.request().method() === "POST",
    );
    await confirmation.getByRole("button", { name: /juntar contatos/i }).click();
    expect((await response).status(), "gestor pode juntar pela ficha").toBe(200);

    expect(await countBy("conversations", "contact_id", idSorriso), "as duas conversas ficaram com A").toBe(2);
    expect(await countBy("conversations", "contact_id", idSorrisoB), "B não guarda conversa").toBe(0);
    const { data: lapide } = await admin
      .from("contacts")
      .select("is_merged_into")
      .eq("id", idSorrisoB)
      .single();
    expect((lapide as { is_merged_into: string | null }).is_merged_into).toBe(idSorriso);
    await capture(page, "10-depois-da-juntada-pela-ficha");
  });

  test("put together for real: the messages from both ends remain with those who stayed, and what didn't fit is announced", async ({
    page,
  }) => {
    const conversationsBeforeMain = await countBy("conversations", "contact_id", idMain);
    const conversationsBeforeAbsorbed = await countBy("conversations", "contact_id", idAbsorbed);
    const msgsBeforeMain = await countMessagesOfContact(idMain);
    const msgsBeforeAbsorbed = await countMessagesOfContact(idAbsorbed);
    expect(conversationsBeforeMain, "fixture: o vencedor tem 1 conversa").toBe(1);
    expect(conversationsBeforeAbsorbed, "fixture: o perdedor tem 1 conversa").toBe(1);
    expect(msgsBeforeMain).toBe(2);
    expect(msgsBeforeAbsorbed).toBe(3);

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/contacts");
    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(NAME_MAIN, { exact: false })).toBeVisible({
      timeout: 20_000,
    });

    const group = groupOfRun(page, dialog);
    await group.locator("label").filter({ hasText: NAME_MAIN }).locator("input").check();
    await group.getByRole("button", { name: /^juntar$/i }).click();

    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toBeVisible({ timeout: 10_000 });
    const response = page.waitForResponse(
      (r) => r.url().includes("/api/v1/contacts/merge") && r.request().method() === "POST",
    );
    await confirmation.getByRole("button", { name: /juntar|confirmar/i }).click();
    const r = await response;
    expect(r.status(), "manager pode fundir").toBe(200);

    const msgsAfter = await countMessagesOfContact(idMain);
    expect(msgsAfter, "nenhuma mensagem se perdeu na fusão").toBe(
      msgsBeforeMain + msgsBeforeAbsorbed,
    );
    expect(
      await countMessagesOfContact(idAbsorbed),
      "a lápide não segura mais mensagem nenhuma",
    ).toBe(0);

    const bodyOfResponse = (await r.json()) as {
      data: { repontado: Record<string, number>; nao_repontado: Record<string, number> };
    };
    expect(
      bodyOfResponse.data.repontado["messages.contact_id"],
      "as mensagens do perdedor foram repontadas",
    ).toBe(msgsBeforeAbsorbed);
    expect(
      bodyOfResponse.data.nao_repontado["conversations.contact_id"],
      "a conversa do perdedor colide com a do vencedor na mesma sessão de canal",
    ).toBe(conversationsBeforeAbsorbed);

    const conversationsAfter = await countBy("conversations", "contact_id", idMain);
    expect(conversationsAfter, "o vencedor segue com a conversa que já tinha").toBe(
      conversationsBeforeMain,
    );

    const notices = await page.locator("[data-sonner-toast]").allInnerTexts();
    expect(
      notices.join(" | "),
      "a fusão parcial precisa dizer quantos registros ficaram no cadastro antigo",
    ).toMatch(/1 registro\(s\) continuaram no cadastro antigo/i);

    const { data: lapide } = await admin
      .from("contacts")
      .select("is_merged_into")
      .eq("id", idAbsorbed)
      .single();
    expect(
      (lapide as { is_merged_into: string | null }).is_merged_into,
      "o absorvido virou lápide apontando para quem ficou",
    ).toBe(idMain);

    await page.reload();
    await page.waitForLoadState("networkidle");
    const search = page.getByPlaceholder(/buscar|pesquisar|search/i).first();
    await search.fill(`Duplicado`);
    await page.waitForTimeout(1200);
    const body = (await page.locator("body").innerText()).toLowerCase();
    expect(body, "quem ficou continua na lista").toContain(NAME_MAIN.toLowerCase());
    expect(body, "o absorvido sai da lista de contatos").not.toContain(
      NAME_ABSORBED.toLowerCase(),
    );
    await capture(page, "05-lista-depois-da-fusao");

    await page.getByRole("button", { name: /duplicados/i }).click();
    const dialogAfter = page.getByRole("dialog");
    await expect(dialogAfter).toBeVisible({ timeout: 20_000 });
    await expect(dialogAfter.getByText(NAME_ABSORBED, { exact: false })).toHaveCount(0);
    await capture(page, "06-duplicados-depois");
  });
});
