import { createHmac } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { loginComoAdmin, type CredsE2E } from "./helpers/login-admin";
import { expect, test } from "./helpers/test";

const PORT = 3996;
const URL_OF_DOUBLE = `http://127.0.0.1:${PORT}`;
const KEY = "sk_e2e_um_clique";
const HAS_DOUBLE =
  process.env.ZERNIO_API_BASE_URL === URL_OF_DOUBLE && process.env.ZERNIO_PLATFORM_API_KEY === KEY;

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/numero-oficial-um-clique");

const SUFFIX = String(Date.now()).slice(-7);
const PERFIL = "6e2e0000000000000000ab01";
const ACCOUNT = "6e2e0000000000000000cd01";
const PHONE = `+55119811${SUFFIX.slice(-5)}`;
const PERFIL_B = "6e2e0000000000000000ab02";
const ACCOUNT_B = "6e2e0000000000000000cd02";
const PHONE_B = `+55119813${SUFFIX.slice(-5)}`;
const ENTRADA = "/api/v1/webhooks/canal-da-instalacao";
const KEYS_OF_WEBHOOK = ["ZERNIO_PLATFORM_WEBHOOK_SECRET", "ZERNIO_PLATFORM_WEBHOOK_ID"];

type Creds = CredsE2E & { org_id: string };

interface Order {
  metodo: string;
  caminho: string;
  query: Record<string, string>;
  corpo: Record<string, unknown> | null;
  autorizacao: string | undefined;
}

const orders: Order[] = [];
const provider = {
  perfis: [] as { _id: string; name: string }[],
  contas: [] as Record<string, unknown>[],
  webhooks: [] as {
    _id: string;
    url: string;
    secret: string;
    events: string[];
    profileIds: string[];
    accountIds: string[];
    isActive: boolean;
  }[],
};

const accountB = () => ({
  _id: ACCOUNT_B,
  platform: "whatsapp",
  username: PHONE_B,
  displayName: "Loja B",
  isActive: true,
  profileId: { _id: PERFIL_B },
});
let server: http.Server | null = null;

function responder(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function doubleOfProvider(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c) => (bruto += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", URL_OF_DOUBLE);
      const metodo = req.method ?? "GET";
      const body = bruto ? (JSON.parse(bruto) as Record<string, unknown>) : null;
      orders.push({
        metodo,
        caminho: url.pathname,
        query: Object.fromEntries(url.searchParams),
        corpo: body,
        autorizacao: req.headers.authorization,
      });
      const r = url.pathname;
      if (metodo === "GET" && r === "/v1/profiles")
        return responder(res, 200, { profiles: provider.perfis });
      if (metodo === "POST" && r === "/v1/profiles") {
        provider.perfis.push({ _id: PERFIL, name: String(body?.name) });
        return responder(res, 201, {
          message: "Profile created successfully",
          profile: { _id: PERFIL },
        });
      }
      if (metodo === "GET" && r === "/v1/connect/whatsapp") {
        const returns = url.searchParams.get("redirect_url") ?? "";
        const perfil = url.searchParams.get("profileId") ?? "";
        return responder(res, 200, {
          authUrl: `${URL_OF_DOUBLE}/cadastro?volta=${encodeURIComponent(returns)}&perfil=${perfil}`,
          state: "estado-do-provedor",
        });
      }
      if (metodo === "GET" && r === "/cadastro") {
        const perfil = url.searchParams.get("perfil") ?? "";
        provider.contas = [
          ...provider.contas.filter((c) => c._id !== ACCOUNT),
          {
            _id: ACCOUNT,
            platform: "whatsapp",
            username: PHONE,
            displayName: "Loja E2E",
            isActive: true,
            profileId: { _id: perfil },
          },
        ];
        const returns = new URL(url.searchParams.get("volta") ?? "");
        for (const [k, v] of Object.entries({
          connected: "whatsapp",
          profileId: perfil,
          accountId: ACCOUNT,
          username: PHONE,
          connect_token: "TOKEN-DE-UMA-VEZ",
        }))
          returns.searchParams.set(k, v);
        res.writeHead(302, { Location: returns.toString() });
        return res.end();
      }
      if (metodo === "GET" && r === "/v1/accounts") {
        const perfil = url.searchParams.get("profileId");
        return responder(res, 200, {
          accounts: provider.contas.filter((c) => (c.profileId as { _id: string })._id === perfil),
        });
      }
      if (metodo === "GET" && r === "/v1/webhooks/settings")
        return responder(res, 200, { webhooks: provider.webhooks });
      if (metodo === "POST" && r === "/v1/webhooks/settings") {
        const w = {
          _id: `wh-e2e-${provider.webhooks.length + 1}`,
          url: String(body?.url),
          secret: String(body?.secret),
          events: (body?.events as string[]) ?? [],
          profileIds: (body?.profileIds as string[]) ?? [],
          accountIds: (body?.accountIds as string[]) ?? [],
          isActive: true,
        };
        provider.webhooks.push(w);
        return responder(res, 200, { success: true, webhook: { _id: w._id } });
      }
      if (metodo === "PUT" && r === "/v1/webhooks/settings") {
        const w = provider.webhooks.find((x) => x._id === body?.webhookId);
        if (!w) return responder(res, 404, { error: "Webhook not found" });
        if (Array.isArray(body?.profileIds)) w.profileIds = body.profileIds as string[];
        if (Array.isArray(body?.accountIds)) w.accountIds = body.accountIds as string[];
        if (typeof body?.isActive === "boolean") w.isActive = body.isActive;
        if (typeof body?.url === "string") w.url = body.url;
        return responder(res, 200, { success: true, webhook: w });
      }
      if (metodo === "DELETE" && r === "/v1/webhooks/settings") {
        const id = url.searchParams.get("webhookId");
        provider.webhooks = provider.webhooks.filter((w) => w._id !== id);
        return responder(res, 200, { success: true });
      }
      if (metodo === "DELETE" && r.startsWith("/v1/accounts/")) {
        provider.contas = provider.contas.filter((c) => c._id !== r.split("/").pop());
        return responder(res, 200, { message: "Account disconnected successfully" });
      }
      return responder(res, 404, { error: "não dublado" });
    });
  });
}

test.describe("Connections — official number with one click, via the installation provider’s account", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });
  test.skip(
    !HAS_DOUBLE,
    "precisa do servidor com ZERNIO_API_BASE_URL e ZERNIO_PLATFORM_API_KEY do dublê",
  );

  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let creds: Creds;
  let sessionId = "";
  let orgB = "";

  test.beforeAll(async () => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    server = doubleOfProvider();
    await new Promise<void>((ok) => server!.listen(PORT, "127.0.0.1", ok));
    await admin
      .from("channel_sessions")
      .update({ archived_at: new Date().toISOString(), status: "STOPPED" })
      .eq("organization_id", creds.org_id)
      .eq("provider", "zernio")
      .is("archived_at", null);
    await admin.from("platform_config").delete().in("chave", KEYS_OF_WEBHOOK);

    const o = await admin
      .from("organizations")
      .insert({
        slug: `um-clique-b-${SUFFIX}`,
        legal_name: "Loja B",
        display_name: "Loja B",
        onboarded_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (o.error) throw o.error;
    orgB = (o.data as { id: string }).id;
    const sB = await admin.from("channel_sessions").insert({
      organization_id: orgB,
      provider: "zernio",
      zernio_account_id: ACCOUNT_B,
      zernio_credencial_da_instalacao: true,
      zernio_profile_id: PERFIL_B,
      webhook_path_token: `um-clique-b-${SUFFIX}`,
      webhook_secret_encrypted: "\\x00",
      phone_number: PHONE_B,
      display_name: "Loja B",
      status: "WORKING",
    });
    if (sB.error) throw sB.error;
    provider.perfis.push({ _id: PERFIL_B, name: `Loja B · ${orgB}` });
    provider.contas.push(accountB());
  });

  test.afterAll(async () => {
    await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
    if (orgB) await admin.from("organizations").delete().eq("id", orgB);
    await admin.from("platform_config").delete().in("chave", KEYS_OF_WEBHOOK);
  });

  async function deliver(
    page: Page,
    account: string,
    wamid: string,
    secret: string,
  ) {
    const event = JSON.stringify({
      id: `evt_${wamid}`,
      event: "message.received",
      account: { id: account },
      message: {
        id: `m_${wamid}`,
        conversationId: account === ACCOUNT ? "6e2e0000000000000000ef01" : "6e2e0000000000000000ef02",
        platform: "whatsapp",
        platformMessageId: wamid,
        direction: "incoming",
        text: "hola, quiero info",
        attachments: [],
        sender: { phoneNumber: `+55119822${SUFFIX.slice(-5)}`, name: "Cliente E2E" },
        sentAt: new Date().toISOString(),
        isRead: false,
      },
    });
    return page.request.post(ENTRADA, {
      data: event,
      headers: {
        "Content-Type": "application/json",
        "X-Zernio-Signature": createHmac("sha256", secret).update(event, "utf8").digest("hex"),
      },
    });
  }

  const messagesIn = async (org: string, wamid: string) =>
    (
      await admin
        .from("messages")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", org)
        .eq("external_id", wamid)
    ).count;

  test("connects via the screen, enters the SINGLE webhook of the installation, and each message lands in your organization", async ({
    page,
  }) => {
    fs.mkdirSync(EVIDENCE, { recursive: true });
    creds = { ...creds, ...(await loginComoAdmin(page, creds)) };
    await page.goto("/app/connections?aba=parceiro");

    const button = page.getByRole("button", { name: /^Conectar (meu|mi) WhatsApp$/ });
    await expect(button).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(/Chave de API|Clave de API/)).toHaveCount(0);
    await page.screenshot({
      path: path.join(EVIDENCE, "01-botao-de-um-clique.png"),
      fullPage: true,
    });

    await page.getByLabel(/Número (novo|nuevo)/).check();
    const origem = new URL(page.url()).origin;
    await button.click();

    await page.waitForURL(/\/app\/connections\?aba=parceiro$/, { timeout: 60_000 });
    await expect(page.getByText(/^(Conectado)$/).first()).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByText(/Configurado automaticamente|Configurado automáticamente/),
    ).toBeVisible();
    await expect(page.getByText(new RegExp(PHONE.replace("+", "\\+")))).toBeVisible();
    await page.screenshot({
      path: path.join(EVIDENCE, "02-conectado-webhook-automatico.png"),
      fullPage: true,
    });

    expect(
      orders.every((p) => p.caminho === "/cadastro" || p.autorizacao === `Bearer ${KEY}`),
    ).toBe(true);
    const perfil = orders.find((p) => p.metodo === "POST" && p.caminho === "/v1/profiles");
    expect(String(perfil?.corpo?.name).endsWith(` · ${creds.org_id}`)).toBe(true);
    const connection = orders.find((p) => p.caminho === "/v1/connect/whatsapp");
    expect(connection?.query).toMatchObject({
      profileId: PERFIL,
      onboarding: "api",
      signup: "hosted",
    });
    expect(connection?.query.redirect_url?.startsWith(`${origem}/auth/partner-return/`)).toBe(true);

    const { data: row } = await admin
      .from("channel_sessions")
      .select(
        "id, zernio_account_id, zernio_token_encrypted, zernio_credencial_da_instalacao, zernio_profile_id, zernio_webhook_id, webhook_path_token, phone_number, status",
      )
      .eq("organization_id", creds.org_id)
      .eq("provider", "zernio")
      .is("archived_at", null)
      .single();
    expect(row).toMatchObject({
      zernio_account_id: ACCOUNT,
      zernio_token_encrypted: null,
      zernio_credencial_da_instalacao: true,
      zernio_profile_id: PERFIL,
      zernio_webhook_id: "wh-e2e-1",
      phone_number: PHONE,
      status: "WORKING",
    });
    sessionId = (row as { id: string }).id;

    expect(provider.webhooks).toHaveLength(1);
    const signature = provider.webhooks[0]!;
    expect(signature.url).toBe(`${origem}${ENTRADA}`);
    expect([...signature.profileIds].sort()).toEqual([PERFIL, PERFIL_B].sort());
    expect(signature.accountIds).toEqual([]);
    expect(signature.isActive).toBe(true);
    expect(signature.events).toContain("message.received");

    const wamidLocal = `wamid.E2E-UM-CLIQUE-A-${SUFFIX}`;
    const wamidB = `wamid.E2E-UM-CLIQUE-B-${SUFFIX}`;
    expect((await deliver(page, ACCOUNT, wamidLocal, signature.secret)).status()).toBe(200);
    expect((await deliver(page, ACCOUNT_B, wamidB, signature.secret)).status()).toBe(200);
    await expect.poll(() => messagesIn(creds.org_id, wamidLocal), { timeout: 20_000 }).toBe(1);
    await expect.poll(() => messagesIn(orgB, wamidB), { timeout: 20_000 }).toBe(1);
    expect(await messagesIn(orgB, wamidLocal)).toBe(0);
    expect(await messagesIn(creds.org_id, wamidB)).toBe(0);

    const wamidX = `wamid.E2E-UM-CLIQUE-X-${SUFFIX}`;
    const nobody = await deliver(page, "6e2e0000000000000000cd99", wamidX, signature.secret);
    expect(nobody.status()).toBe(200);
    expect(((await nobody.json()) as { data: { reason: string } }).data.reason).toBe(
      "conta_desconhecida",
    );
    expect(
      (await deliver(page, ACCOUNT, `${wamidLocal}-forjada`, "segredo-de-outra-pessoa-123")).status(),
    ).toBe(401);
  });

  test("deleting the connection disconnects the number and leaves the webhook handing over to the other organization", async ({
    page,
  }) => {
    test.skip(!sessionId, "depende do caso anterior");
    creds = { ...creds, ...(await loginComoAdmin(page, creds)) };
    const r = await page.request.delete(`/api/v1/channel-sessions/${sessionId}`);
    expect(r.status()).toBe(200);
    expect(
      orders.some((p) => p.metodo === "DELETE" && p.caminho === "/v1/webhooks/settings"),
    ).toBe(false);
    expect(
      orders.some((p) => p.metodo === "DELETE" && p.caminho === `/v1/accounts/${ACCOUNT}`),
    ).toBe(true);
    expect(provider.webhooks).toHaveLength(1);
    expect(provider.webhooks[0]).toMatchObject({ profileIds: [PERFIL_B], isActive: true });
    expect(provider.contas.map((c) => c._id)).toEqual([ACCOUNT_B]);

    const wamidB2 = `wamid.E2E-UM-CLIQUE-B2-${SUFFIX}`;
    expect((await deliver(page, ACCOUNT_B, wamidB2, provider.webhooks[0]!.secret)).status()).toBe(
      200,
    );
    await expect.poll(() => messagesIn(orgB, wamidB2), { timeout: 20_000 }).toBe(1);
  });
});
