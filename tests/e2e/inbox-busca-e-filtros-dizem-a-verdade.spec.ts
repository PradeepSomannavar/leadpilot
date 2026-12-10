import { expect, test } from "./helpers/test";

import { waitForShortCacheExpiry, waitForExternalWrite } from "./helpers/short-lived-cache";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const FIELD_OF_SEARCH = "Search conversations";

test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  await loginAsAdmin(page, readCredentials());
  await page.goto("/app/inbox");
  await expect(page.getByLabel(FIELD_OF_SEARCH)).toBeVisible();
});

test("a single letter does not generate an error on the screen or a request", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/conversations?")) orders.push(r.url());
  });

  await page.getByLabel(FIELD_OF_SEARCH).fill("a");
  await page.waitForTimeout(600);

  expect(
    orders.filter((u) => u.includes("search=")),
    "a tela pediu a busca que a rota recusa",
  ).toEqual([]);
  await expect(
    page.getByText(/erro|falhou|internal/i),
    "apareceu erro ao digitar a primeira letra",
  ).toHaveCount(0);
});

test("CONTROL: with two characters the search GOES to the server", async ({ page }) => {
  const orders: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("search=")) orders.push(r.url());
  });

  await page.getByLabel(FIELD_OF_SEARCH).fill("an");
  await expect
    .poll(() => orders.length, { timeout: 5_000 })
    .toBeGreaterThan(0);
});

test("the placeholder promises what the search does — the LAST message", async ({ page }) => {
  await expect(page.getByLabel(FIELD_OF_SEARCH)).toHaveAttribute(
    "placeholder",
    /última mensagem/i,
  );
});

test("empty list by filter does NOT pass for an empty box, and keeps the output", async ({
  page,
}) => {
  await page.getByLabel(FIELD_OF_SEARCH).fill("zzqqxxnaoexiste");

  await expect(
    page.getByText(/Sem conversas por aqui/i),
    "a tela afirmou caixa vazia com um filtro ativo",
  ).toHaveCount(0);
  await expect(page.getByText(/Nenhuma conversa com esses filtros/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /Limpar filtros/i })).toBeVisible();
});

test("\"Clear filters\" returns the list and KEEP the tab", async ({ page }) => {
  await page.getByLabel(FIELD_OF_SEARCH).fill("zzqqxxnaoexiste");
  await expect(page.getByRole("button", { name: /Limpar filtros/i })).toBeVisible();

  await page.getByRole("button", { name: /Limpar filtros/i }).click();

  await expect(page.getByLabel(FIELD_OF_SEARCH)).toHaveValue("");
  await expect(
    page.getByText(/Nenhuma conversa com esses filtros/i),
  ).toHaveCount(0);
});

test("\"Unread\" GOES to the server — the defect was to filter the loaded page", async ({
  page,
}) => {
  const withUnread: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("unread=true")) withUnread.push(r.url());
  });

  await page.getByRole("button", { name: /Não lidos/i }).click();

  await expect
    .poll(() => withUnread.length, { timeout: 5_000 })
    .toBeGreaterThan(0);
});

test("switching tabs right after typing DOES NOT go back to the previous tab", async ({ page }) => {
  await page.getByLabel(FIELD_OF_SEARCH).fill("teste");
  await page.getByRole("tab", { name: /Todas/i }).click();
  await page.waitForTimeout(600);

  await expect(
    page.getByRole("tab", { name: /Todas/i }),
    "o debounce desfez a troca de aba",
  ).toHaveAttribute("aria-selected", "true");
});

test("the \"Closed\" tab shows number", async ({ page }) => {
  const open = await page.request.post("/api/v1/conversations/open-with-contact", {
    data: { phone_number: `+5511${Date.now().toString().slice(-9)}`, name: "Arquivo do teste" },
  });
  expect(open.ok(), await open.text()).toBe(true);
  const { data: conversation } = await open.json();

  const closed = await page.request.patch(`/api/v1/conversations/${conversation.conversation_id}`, {
    data: { status: "closed" },
  });
  expect(closed.ok(), await closed.text()).toBe(true);

  await page.reload();
  await expect(page.getByRole("tab", { name: /Fechadas/i })).toHaveText(/\d/);
});

test("number and Unread survive recharge and remain in your organization", async ({ page }) => {
  test.setTimeout(240_000);
  const { randomUUID } = await import("node:crypto");
  const { mkdirSync } = await import("node:fs");
  const { createClient } = await import("@supabase/supabase-js");
  const { testSupabaseCredentials: credentialsSupabaseOfTeste } = await import("../../scripts/lib/test-env");
  const c = credentialsSupabaseOfTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(c.url).hostname);
  const db = createClient(c.url, c.serviceRole, { auth: { persistSession: false } });
  const user = readCredentials().users.admin as { email: string; id: string };
  const orgs: string[] = [];
  const suffix = randomUUID().slice(0, 8);
  const insert = async (table: string, dateLocal: Record<string, unknown>): Promise<string> => {
    const { data: date, error } = await db.from(table).insert(dateLocal).select("id").single();
    expect(error).toBeNull();
    return date!.id as string;
  };
  const switchValue = async (id: string) => {
    const selector = page.getByTestId("tenant-switcher");
    await selector.click();
    await page.getByTestId(`tenant-switcher-item-${id}`).click();
    await expect(selector).toBeEnabled();
    await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === "active_org")?.value).toBe(id);
  };
  const number = page.getByRole("combobox", { name: "Filter by WhatsApp number" });
  const notRead = page.getByRole("button", { name: "Unread", exact: true });
  try {
    const channels: { org: string; id: string; nome: string }[] = [];
    for (const letter of ["A", "B"]) {
      const org = await insert("organizations", {
        slug: `filtros-${letter.toLowerCase()}-${suffix}`,
        display_name: `Filtros ${letter} ${suffix}`, legal_name: `Filtros ${letter}`,
        onboarded_at: new Date().toISOString(),
      });
      orgs.push(org);
      const bond = await db.from("user_organizations").insert({
        organization_id: org, user_id: user.id, role: "admin", accepted_at: new Date().toISOString(),
      });
      expect(bond.error).toBeNull();
      for (const reserve of [0, 1, 2]) {
        const name = `Número ${letter}${reserve ? ` reserva ${reserve}` : ""} ${suffix}`;
        const id = await insert("channel_sessions", {
          organization_id: org, display_name: name, waha_session_name: `filtros-${randomUUID()}`,
          status: "WORKING", webhook_secret_encrypted: "\\x00",
        });
        if (!reserve) channels.push({ org, id, nome: name });
      }
    }
    await waitForExternalWrite(async () => {
      await page.reload();
      await page.getByTestId("tenant-switcher").click({ timeout: 3_000 });
      await expect(page.getByTestId(`tenant-switcher-item-${channels[1]!.org}`)).toBeVisible({ timeout: 3_000 });
      await page.keyboard.press("Escape");
      await expect(page.getByTestId(`tenant-switcher-item-${channels[1]!.org}`)).toHaveCount(0);
    });
    await switchValue(channels[0]!.org);
    await number.click();
    await page.getByRole("option", { name: channels[0]!.nome, exact: true }).click();
    await notRead.click();
    await expect(notRead).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(number).toHaveText(channels[0]!.nome);
    await expect(notRead).toHaveAttribute("aria-pressed", "true");

    await switchValue(channels[1]!.org);
    await expect(number).toHaveText("All numbers");
    await expect(notRead).toHaveAttribute("aria-pressed", "false");
    await number.click();
    await page.getByRole("option", { name: channels[1]!.nome, exact: true }).click();
    await switchValue(channels[0]!.org);
    await expect(number).toHaveText(channels[0]!.nome);
    await expect(notRead).toHaveAttribute("aria-pressed", "true");
    await switchValue(channels[1]!.org);
    await expect(number).toHaveText(channels[1]!.nome);
    await expect(notRead).toHaveAttribute("aria-pressed", "false");

    const removed = await db.from("channel_sessions").delete().eq("organization_id", channels[1]!.org).eq("id", channels[1]!.id);
    expect(removed.error).toBeNull();
    await page.reload();
    await expect(number).toHaveText("Number removed");
    mkdirSync("evidence/antigos-core-3402", { recursive: true });
    await page.screenshot({ path: "evidence/antigos-core-3402/numero-removido.png" });
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await page.reload();
    await expect(number).toHaveText("All numbers");
    await switchValue(channels[0]!.org);
    await expect(number).toHaveText(channels[0]!.nome);
    await expect(notRead).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: "evidence/antigos-core-3402/filtros-restaurados.png" });

    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("Blocked", "SecurityError"); } });
    });
    await page.reload();
    await expect(notRead).toHaveAttribute("aria-pressed", "false");
    await notRead.click();
    await expect(notRead).toHaveAttribute("aria-pressed", "true");
    await number.click();
    await page.getByRole("option", { name: channels[0]!.nome, exact: true }).click();
    await expect(number).toHaveText(channels[0]!.nome);
  } finally {
    const limpezas = await Promise.allSettled(orgs.map((id) => db.from("organizations").delete().eq("id", id)));
    expect(limpezas.every((r) => r.status === "fulfilled" && r.value.error === null), "limpeza das organizações da própria spec").toBe(true);
    await waitForShortCacheExpiry();
  }
});
