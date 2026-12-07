import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";
import { locationBody } from "../../lib/messaging/localizacao";
import { openConversation, admin, capture, creds, insertQaRecord, login, recordQaEvidence } from "./qa-l12-comum";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const KEY = `AIzaChaveFalsaDeTesteE2E${`${Date.now()}`.slice(-6)}`;


async function loginWithTotp(page: import("@playwright/test").Page, email: string, password: string): Promise<void> {
  const secret = (JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as { admin_totp?: { secret: string } }).admin_totp
    ?.secret;
  if (!secret) throw new Error("sem admin_totp em .e2e-creds.json");

  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click({ timeout: 15_000 });
  await page.waitForURL(/\/login\/mfa/, { timeout: 90_000 });

  const digit1 = page.locator('input[aria-label="Dígito 1"]');
  const refusal = page.locator("form").getByRole("alert");
  for (let i = 0; i < 3; i++) {
    if (msUntilNextTotpWindow() < 3_000) await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await digit1.click({ timeout: 15_000 });
    await page.keyboard.type(generateTotp(secret), { delay: 40 });
    const outcome = await Promise.race([
      page.waitForURL(/\/app\//, { timeout: 60_000 }).then(() => "entrou" as const, () => "nada" as const),
      refusal.waitFor({ state: "visible", timeout: 60_000 }).then(() => "recusado" as const, () => "nada" as const),
    ]);
    if (outcome === "entrou") return;
    recordQaEvidence(`[ambiente] MFA de ${email}: tentativa ${i + 1} = ${outcome}`);
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
  }
  throw new Error(`MFA falhou para ${email} (url=${page.url()})`);
}

test.describe("Maps in Providers", () => {
  test.describe.configure({ timeout: 300_000 });

  test("records the encrypted key, shows only the last 4, explains Google's refusal and removes", async ({ page }) => {
    const c = creds();
    await admin.from("map_provider_credentials").delete().eq("organization_id", c.org_id);

    await loginWithTotp(page, c.users.admin!.email, c.password);
    await page.goto("/app/ai/providers");
    const card = page.getByTestId("cartao-de-mapas");
    await card.scrollIntoViewIfNeeded({ timeout: 60_000 });
    await expect(card.getByTestId("mapas-estado")).toHaveText("No key", { timeout: 30_000 });
    await expect(card.getByTestId("mapas-testar")).toBeDisabled();

    await card.getByTestId("mapas-chave").fill(KEY);
    await capture(page, "mapas-01-chave-colada");
    await card.getByTestId("mapas-salvar").click();
    await expect(card.getByTestId("mapas-estado")).toContainText(`Chave gravada ···${KEY.slice(-4)}`, {
      timeout: 30_000,
    });


    const { data: date } = await admin
      .from("map_provider_credentials")
      .select("api_key_last4, api_key_encrypted")
      .eq("organization_id", c.org_id)
      .single();
    const row = date as { api_key_last4: string; api_key_encrypted: string };
    expect(row.api_key_last4).toBe(KEY.slice(-4));
    expect(String(row.api_key_encrypted)).not.toContain(KEY);
    await expect(card.getByTestId("mapas-chave")).toHaveValue("");
    expect(await page.content()).not.toContain(KEY);


    await card.getByTestId("mapas-testar").click();
    const result = card.getByTestId("mapas-resultado");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(result).not.toContainText("Funcionou");
    recordQaEvidence(`mapas · teste com chave falsa = ${await result.innerText()}`);
    await capture(page, "mapas-02-teste-explica-a-recusa");

    await card.getByTestId("mapas-remover").click();
    await expect(card.getByTestId("mapas-estado")).toHaveText("No key", { timeout: 30_000 });
    const { count } = await admin
      .from("map_provider_credentials")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", c.org_id);
    expect(count).toBe(0);
  });

  test("the pin card in the conversation shows the approximate street and city", async ({ page }) => {
    const c = creds();
    const PREFIX = "Pino Aproximado E2E";
    const clean = async () => {
      const { data: date } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", c.org_id)
        .like("display_name", `${PREFIX}%`);
      const ids = ((date as Array<{ id: string }> | null) ?? []).map((x) => x.id);
      if (ids.length === 0) return;
      await admin.from("messages").delete().in("contact_id", ids);
      await admin.from("conversations").delete().in("contact_id", ids);
      await admin.from("contacts").delete().in("id", ids);
    };
    await clean();

    const { data: session } = await admin
      .from("channel_sessions")
      .select("id")
      .eq("organization_id", c.org_id)
      .limit(1)
      .maybeSingle();
    const sessionId =
      (session as { id: string } | null)?.id ??
      (await insertQaRecord("channel_sessions", {
        organization_id: c.org_id,
        waha_session_name: `e2e-pino-aprox-${Date.now()}`,
        webhook_secret_encrypted: "e2e",
      }));
    const contactId = await insertQaRecord("contacts", {
      organization_id: c.org_id,
      display_name: `${PREFIX} ${Date.now()}`,
      phone_number: `+55419${String(Date.now()).slice(-8)}`,
    });
    const now = new Date().toISOString();
    const conversationId = await insertQaRecord("conversations", {
      organization_id: c.org_id,
      contact_id: contactId,
      channel_session_id: sessionId,
      status: "open",
      last_message_at: now,
      last_inbound_at: now,
    });
    const location = {
      latitude: -25.4284,
      longitude: -49.2733,
      aproximado: { rua: "Rua XV de Novembro", cidade: "Curitiba", regiao: "Paraná" },
    };
    await insertQaRecord("messages", {
      organization_id: c.org_id,
      conversation_id: conversationId,
      channel_session_id: sessionId,
      contact_id: contactId,
      direction: "inbound",
      status: "delivered",
      sent_via: "external_device",
      type: "location",
      body: locationBody(location),
      metadata: { location: location },
      sent_at: now,
    });

    try {
      await login(page, c.users.agent!.email, c.password);
      await openConversation(page, conversationId);
      const detalhe = page.getByTestId("pino-detalhe");
      await expect(detalhe).toBeVisible({ timeout: 60_000 });
      const expected = "Rua XV de Novembro, Curitiba, Paraná (aprox.)";
      await expect(detalhe).toHaveText(expected);
      await expect(detalhe).toHaveAttribute("title", expected);

      const link = page.locator("a", { has: detalhe });
      await expect(link).toHaveAttribute("href", "https://maps.google.com/?q=-25.4284,-49.2733");
      const box = await detalhe.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { largura: r.width, altura: r.height, rolagem: el.scrollWidth, cliente: el.clientWidth };
      });
      recordQaEvidence(`mapas · cartão do pino = ${JSON.stringify(box)}`);
      expect(box.altura).toBeGreaterThan(0);
      await capture(page, "mapas-03-pino-na-conversa");
    } finally {
      await clean();
    }
  });
});
