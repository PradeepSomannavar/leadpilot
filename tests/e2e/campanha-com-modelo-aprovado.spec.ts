import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const PORT = 3997;
const URL_OF_DOUBLE = `http://127.0.0.1:${PORT}`;
const ACCOUNT = "ACC-E2E-CAMPANHA";
const HAS_DOUBLE = process.env.ZERNIO_API_BASE_URL === URL_OF_DOUBLE && process.env.ZERNIO_ACCOUNT_ID === ACCOUNT;

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/campanha-com-modelo-aprovado");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
}

const SUFFIX = String(Date.now()).slice(-7);
const LABEL = `e2e-campanha-modelo-${SUFFIX}`;
const LABEL_FAST = `e2e-campanha-rapida-${SUFFIX}`;
const NAMES_OF_FAST = ["Ana", "Bea", "Carla"];
const LABEL_BROADCAST = `e2e-campanha-broadcast-${SUFFIX}`;
const NAMES_OF_BROADCAST = ["Dora", "Eva", "Flor"];
const LABEL_RESUME = `e2e-campanha-retomada-${SUFFIX}`;
const NAMES_OF_RESUME = ["Gina", "Hilda", "Iris"];
const TRANSMISSION = `BC-E2E-${SUFFIX}`;
const TEMPLATE = "oferta_e2e_campanha";
const PAUSED = "pausado_e2e_campanha";
const IMAGE_SAVES = "https://example.com/e2e/cafeteira.jpg";
const NUMBER_OF_CHANNEL = `Número oficial E2E ${SUFFIX}`;
const NAME_OF_CAMPAIGN = `Campanha com modelo E2E ${SUFFIX}`;
const COMPONENTS = [
  { type: "HEADER", format: "IMAGE" },
  { type: "BODY", text: "Olá {{1}}! A {{2}} sai por R$ 189,90 com frete grátis. Quer que a gente separe uma?" },
  { type: "FOOTER", text: "Loja Exemplo" },
  { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Sim, quero" }, { type: "QUICK_REPLY", text: "Não, obrigado" }] },
];

const received: { metodo: string; caminho: string; corpo: Record<string, unknown> | null }[] = [];
let server: http.Server | null = null;

const transmission = { id: TRANSMISSION, criadas: 0, telefones: [] as string[], estado: "draft", recusarOEnvio: false };

function responseOfBroadcast(metodo: string, pathLocal: string, body: Record<string, unknown> | null): unknown {
  if (metodo === "GET" && pathLocal === "/v1/accounts") {
    return { accounts: [{ _id: ACCOUNT, profileId: { _id: "PERFIL-E2E", name: "Perfil E2E" } }] };
  }
  if (metodo === "POST" && pathLocal === "/v1/broadcasts") {
    transmission.criadas += 1;
    transmission.id = transmission.criadas === 1 ? TRANSMISSION : `${TRANSMISSION}-${transmission.criadas}`;
    transmission.telefones = [];
    transmission.estado = "draft";
    return { success: true, broadcast: { id: transmission.id, status: "draft" } };
  }
  const base = `/v1/broadcasts/${transmission.id}`;
  if (metodo === "POST" && pathLocal === `${base}/recipients`) {
    const newValue = ((body?.phones as string[]) ?? []).filter((t) => !transmission.telefones.includes(t));
    transmission.telefones.push(...newValue);
    return { success: true, added: newValue.length, skipped: 0 };
  }
  if (metodo === "DELETE" && pathLocal === base) {
    transmission.telefones = [];
    return { success: true };
  }
  if (metodo === "POST" && pathLocal === `${base}/send`) {
    if (transmission.recusarOEnvio) {
      transmission.recusarOEnvio = false;
      return { success: false, code: "http_503", error: "fora do ar" };
    }
    transmission.estado = "completed";
    return { success: true, status: "completed", sent: transmission.telefones.length, failed: 0 };
  }
  if (metodo === "GET" && pathLocal === base) {
    return { success: true, broadcast: { id: transmission.id, status: transmission.estado } };
  }
  if (metodo === "GET" && pathLocal === `${base}/recipients`) {
    const now = new Date().toISOString();
    return {
      success: true,
      recipients: transmission.telefones.map((t, i) => ({
        id: `r${i}`,
        platformIdentifier: t.replace(/\D/g, ""),
        contactName: t,
        status: transmission.estado === "draft" ? "pending" : "delivered",
        messageId: `wamid.BC${SUFFIX}-${transmission.criadas}-${i}`,
        sentAt: now,
        deliveredAt: now,
        readAt: null,
      })),
      pagination: { total: transmission.telefones.length, limit: 100, skip: 0, hasMore: false },
    };
  }
  return null;
}

function doubleOfProvider(): http.Server {
  return http.createServer((req, res) => {
    let bruto = "";
    req.on("data", (c) => (bruto += c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", URL_OF_DOUBLE);
      const body = bruto ? (JSON.parse(bruto) as Record<string, unknown>) : null;
      received.push({ metodo: req.method ?? "", caminho: url.pathname, corpo: body });
      const broadcast = responseOfBroadcast(req.method ?? "", url.pathname, body);
      if (broadcast !== null) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(broadcast));
        return;
      }
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: { messageId: `wamid.E2E${SUFFIX}-${received.length}`, conversationId: "6a3580f68fcd5b3a5b946bf8" },
        }),
      );
    });
  });
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

test.describe("Campaigns - official number sends approved model", () => {
  test.describe.configure({ mode: "serial", timeout: 240_000 });

  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  let creds: Creds;
  let sessionId = "";
  let campaignId = "";
  let campaignFastId = "";
  let campaignBroadcastId = "";
  let campaignResumeId = "";

  test.beforeAll(async () => {
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    if (HAS_DOUBLE) {
      server = doubleOfProvider();
      await new Promise<void>((ok) => server!.listen(PORT, "127.0.0.1", ok));
    }
    const { data: session, error: errorSession } = await admin
      .from("channel_sessions")
      .insert({
        organization_id: creds.org_id,
        provider: "zernio",
        zernio_account_id: ACCOUNT,
        webhook_path_token: `e2e-campanha-modelo-${SUFFIX}`,
        webhook_secret_encrypted: "\\x00",
        display_name: NUMBER_OF_CHANNEL,
        phone_number: `+551197${SUFFIX}`,
        status: "WORKING",
      })
      .select("id")
      .single();
    if (errorSession) throw new Error(`sessão oficial: ${errorSession.message}`);
    sessionId = (session as { id: string }).id;
    const { error: errorKnobs } = await admin.from("channel_knobs").insert({
      organization_id: creds.org_id,
      channel_session_id: sessionId,
      window_start_hour: 0,
      window_end_hour: 24,
      allow_sunday: true,
    });
    if (errorKnobs) throw new Error(`janela do número: ${errorKnobs.message}`);

    const { error: errorTemplates } = await admin.from("meta_templates").insert([
      {
        organization_id: creds.org_id,
        channel_session_id: sessionId,
        waba_id: ACCOUNT,
        name: TEMPLATE,
        language: "pt_BR",
        status: "APPROVED",
        category: "MARKETING",
        components: COMPONENTS,
        contract_hash: "",
        parameter_format: "POSITIONAL",
        saved_values: { "header:1": IMAGE_SAVES },
      },
      {
        organization_id: creds.org_id,
        channel_session_id: sessionId,
        waba_id: ACCOUNT,
        name: PAUSED,
        language: "pt_BR",
        status: "PAUSED",
        category: "MARKETING",
        components: [{ type: "BODY", text: "Modelo pausado" }],
        contract_hash: "",
        parameter_format: "POSITIONAL",
        saved_values: {},
      },
    ]);
    if (errorTemplates) throw new Error(`modelos: ${errorTemplates.message}`);

    const { error: errorContacts } = await admin.from("contacts").insert([
      {
        organization_id: creds.org_id,
        display_name: `Maria José E2E ${SUFFIX}`,
        phone_number: `+55119${SUFFIX}1`,
        tags: [LABEL],
      },
      {
        organization_id: creds.org_id,
        display_name: `+55 11 9${SUFFIX}2`,
        phone_number: `+55119${SUFFIX}2`,
        tags: [LABEL],
      },
    ]);
    if (errorContacts) throw new Error(`contatos: ${errorContacts.message}`);

    const { error: errorFast } = await admin.from("contacts").insert(
      NAMES_OF_FAST.map((name, i) => ({
        organization_id: creds.org_id,
        display_name: `${name} E2E ${SUFFIX}`,
        phone_number: `+55118${SUFFIX}${i}`,
        tags: [LABEL_FAST],
      })),
    );
    if (errorFast) throw new Error(`contatos da rápida: ${errorFast.message}`);

    const { error: errorBroadcast } = await admin.from("contacts").insert(
      NAMES_OF_BROADCAST.map((name, i) => ({
        organization_id: creds.org_id,
        display_name: `${name} E2E ${SUFFIX}`,
        phone_number: `+55117${SUFFIX}${i}`,
        tags: [LABEL_BROADCAST],
      })),
    );
    if (errorBroadcast) throw new Error(`contatos do broadcast: ${errorBroadcast.message}`);

    const { error: errorResume } = await admin.from("contacts").insert(
      NAMES_OF_RESUME.map((name, i) => ({
        organization_id: creds.org_id,
        display_name: `${name} E2E ${SUFFIX}`,
        phone_number: `+55116${SUFFIX}${i}`,
        tags: [LABEL_RESUME],
      })),
    );
    if (errorResume) throw new Error(`contatos da retomada: ${errorResume.message}`);
  });

  test.afterAll(async () => {
    for (const id of [campaignId, campaignFastId, campaignBroadcastId, campaignResumeId].filter(Boolean)) {
      await admin.from("campaign_recipients").delete().eq("campaign_id", id);
      await admin.from("campaigns").delete().eq("id", id);
    }
    for (const label of [LABEL, LABEL_FAST, LABEL_BROADCAST, LABEL_RESUME]) {
      const { data: date } = await admin.from("contacts").select("id").contains("tags", [label]);
      const ids = ((date as Array<{ id: string }> | null) ?? []).map((c) => c.id);
      if (ids.length) {
        await admin.from("messages").delete().in("contact_id", ids);
        await admin.from("conversations").delete().in("contact_id", ids);
        await admin.from("contacts").delete().in("id", ids);
      }
    }
    if (sessionId) {
      await admin.from("meta_templates").delete().eq("channel_session_id", sessionId);
      await admin.from("channel_sessions").delete().eq("id", sessionId);
    }
    await new Promise<void>((ok) => (server ? server.close(() => ok()) : ok()));
  });

  test("⭐ choose the model, say where each variable comes from, see the preview and save", async ({ page }) => {
    fs.mkdirSync(EVIDENCE, { recursive: true });
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/campaigns/new");

    await page.locator("#nome").fill(NAME_OF_CAMPAIGN);
    await page.locator("#canal").selectOption(sessionId);

    const block = page.getByTestId("modelo-da-campanha");
    await expect(block).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel("Message text")).toHaveCount(0);
    const selector = page.locator("#modelo");
    await expect(selector.locator(`option[value="${PAUSED}|pt_BR"]`)).toBeDisabled();
    await selector.selectOption(`${TEMPLATE}|pt_BR`);

    const variables = page.getByTestId("variaveis-do-modelo");
    await expect(variables).toBeVisible();
    await expect(page.getByLabel("Texto fixo: a mídia do cabeçalho")).toHaveValue(IMAGE_SAVES);
    await expect(page.getByTestId("variaveis-incompletas")).toContainText("{{1}}");

    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("contact_first_name");
    await page.getByLabel("Origem: {{2}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{2}}", { exact: true }).fill("Cafeteira Elétrica");
    await expect(page.getByTestId("variaveis-incompletas")).toHaveCount(0);

    const preview = page.getByTestId("previa-modelo");
    await expect(preview).toContainText("Olá [Primeiro nome do contato]! A Cafeteira Elétrica sai por R$ 189,90");
    await expect(preview).toContainText("Sim, quero");
    await expect(preview.locator("img")).toHaveAttribute("src", IMAGE_SAVES);
    await page.screenshot({ path: path.join(EVIDENCE, "01-modelo-escolhido-com-previa.png"), fullPage: true });

    await page.getByLabel("With any of these tags").fill(LABEL);
    await page.getByRole("button", { name: "See how many people" }).click();
    await expect(page.getByText(/1\s*podem receber/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Falta um dado que a mensagem usa/)).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "02-publico-com-quem-fica-de-fora.png"), fullPage: true });

    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    campaignId = page.url().split("/").pop()!;

    const { data: recorded } = await admin
      .from("campaigns")
      .select("message_mode, message_body, provider_template_name, provider_template_language, provider_template_variables")
      .eq("id", campaignId)
      .single();
    expect(recorded).toMatchObject({
      message_mode: "template",
      message_body: null,
      provider_template_name: TEMPLATE,
      provider_template_language: "pt_BR",
      provider_template_variables: {
        "header:1": { kind: "fixed", value: IMAGE_SAVES },
        "1": { kind: "contact_first_name" },
        "2": { kind: "fixed", value: "Cafeteira Elétrica" },
      },
    });

    const inDetalhe = page.getByTestId("modelo-no-detalhe");
    await expect(inDetalhe).toContainText(TEMPLATE);
    await expect(inDetalhe.getByTestId("previa-modelo")).toContainText("Cafeteira Elétrica");
    await page.screenshot({ path: path.join(EVIDENCE, "03-detalhe-do-rascunho.png"), fullPage: true });
  });

  test("preparing the list freezes the values of each contact", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/campaigns/${campaignId}`);
    await page.getByRole("button", { name: "Prepare list" }).click();
    await expect(page.getByRole("button", { name: "Send test" })).toBeVisible({ timeout: 60_000 });

    const { data: recipients } = await admin
      .from("campaign_recipients")
      .select("status, exclusion_reason, variables, rendered_body")
      .eq("campaign_id", campaignId);
    const list = (recipients ?? []) as Array<{
      status: string;
      exclusion_reason: string | null;
      variables: { modelo?: Record<string, string> };
      rendered_body: string | null;
    }>;
    const eligible = list.find((d) => d.status === "pending");
    expect(eligible?.variables.modelo).toEqual({ "header:1": IMAGE_SAVES, "1": "Maria", "2": "Cafeteira Elétrica" });
    expect(eligible?.rendered_body).toBe("Olá Maria! A Cafeteira Elétrica sai por R$ 189,90 com frete grátis. Quer que a gente separe uma?");
    expect(list.find((d) => d.status === "skipped")?.exclusion_reason).toBe("variavel_ausente");
    await page.screenshot({ path: path.join(EVIDENCE, "04-lista-preparada.png"), fullPage: true });
  });

  test("the test send comes out as a template, with the values in order and the header image", async ({ page }) => {
    test.skip(!HAS_DOUBLE, `precisa do dublê do provedor: ZERNIO_API_BASE_URL=${URL_OF_DOUBLE} ZERNIO_ACCOUNT_ID=${ACCOUNT}`);
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/campaigns/${campaignId}`);
    await page.getByRole("button", { name: "Send test" }).click();
    await page.getByLabel("Test contact").fill(`Maria José E2E ${SUFFIX}`);
    await page.getByRole("button", { name: "Send to this one" }).first().click();

    await expect.poll(() => received.filter((r) => r.caminho === "/v1/inbox/conversations").length, { timeout: 30_000 }).toBe(1);
    const order = received.find((r) => r.caminho === "/v1/inbox/conversations")!.corpo!;
    expect(order).toMatchObject({
      accountId: ACCOUNT,
      templateName: TEMPLATE,
      templateLanguage: "pt_BR",
      templateParams: ["Maria", "Cafeteira Elétrica"],
      headerMedia: { type: "image", link: IMAGE_SAVES },
    });

    const { data: msg } = await admin
      .from("messages")
      .select("type, body, template_name, status")
      .eq("organization_id", creds.org_id)
      .eq("template_name", TEMPLATE)
      .order("created_at", { ascending: false })
      .limit(1)
      .single();
    expect(msg).toMatchObject({
      type: "template",
      template_name: TEMPLATE,
      body: "Olá Maria! A Cafeteira Elétrica sai por R$ 189,90 com frete grátis. Quer que a gente separe uma?",
    });
    await page.screenshot({ path: path.join(EVIDENCE, "05-teste-enviado.png"), fullPage: true });
  });

  test("the official number offers fast shipping, and the confirmation says how long it takes to leave", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto(`/app/campaigns/${campaignId}`);

    const speed = page.getByTestId("velocidade-da-campanha");
    await expect(speed).toBeVisible({ timeout: 30_000 });
    await expect(speed.getByRole("radio", { name: "Gradual" })).toBeChecked();
    await speed.getByRole("radio", { name: "Fast" }).check();
    await expect(page.locator("#r-intervalo")).toHaveCount(0);
    await page.getByRole("button", { name: "Save pace" }).click();
    await expect(page.getByText("Pace saved.")).toBeVisible({ timeout: 30_000 });

    const { data: saves } = await admin.from("campaigns").select("velocidade").eq("id", campaignId).single();
    expect((saves as { velocidade: string }).velocidade).toBe("rapida");

    await page.getByRole("button", { name: "Start sending" }).click();
    await expect(page.getByText(/Envio rápido: sai tudo em cerca de 1 min\./)).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "06-envio-rapido-escolhido.png"), fullPage: true });
    await page.getByRole("button", { name: "Back" }).click();
  });

  test("⭐ fast sending: one round sends the entire list, each with their name", async ({ page }) => {
    test.skip(!HAS_DOUBLE, `precisa do dublê do provedor: ZERNIO_API_BASE_URL=${URL_OF_DOUBLE} ZERNIO_ACCOUNT_ID=${ACCOUNT}`);
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/campaigns/new");

    await page.locator("#nome").fill(`Rápida E2E ${SUFFIX}`);
    await page.locator("#canal").selectOption(sessionId);
    await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: 30_000 });
    await page.locator("#modelo").selectOption(`${TEMPLATE}|pt_BR`);
    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("contact_first_name");
    await page.getByLabel("Origem: {{2}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{2}}", { exact: true }).fill("Cafeteira Elétrica");
    await page.getByLabel("With any of these tags").fill(LABEL_FAST);
    await page.getByTestId("velocidade-da-campanha").getByRole("radio", { name: "Fast" }).check();
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    campaignFastId = page.url().split("/").pop()!;

    await page.getByRole("button", { name: "Prepare list" }).click();
    await expect(page.getByRole("button", { name: "Start sending" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Start sending" }).click();
    await expect(page.getByText(/Envio rápido: sai tudo em cerca de 1 min\./)).toBeVisible();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect
      .poll(async () => {
        const { data: date } = await admin.from("campaigns").select("status").eq("id", campaignFastId).single();
        return (date as { status: string } | null)?.status;
      }, { timeout: 30_000 })
      .toBe("running");

    const before = received.length;
    const tick = await page.request.post("/api/v1/cron/campaign-worker", {
      headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
    });
    expect(tick.ok(), `rodada: ${tick.status()} ${await tick.text()}`).toBe(true);

    const sent = received.slice(before).filter((r) => r.caminho === "/v1/inbox/conversations");
    expect(sent).toHaveLength(NAMES_OF_FAST.length);
    const first = sent.map((r) => (r.corpo!.templateParams as string[])[0]).sort();
    expect(first).toEqual([...NAMES_OF_FAST].sort());

    const { data: recipients } = await admin
      .from("campaign_recipients")
      .select("status")
      .eq("campaign_id", campaignFastId);
    expect(((recipients ?? []) as Array<{ status: string }>).map((d) => d.status)).toEqual(
      NAMES_OF_FAST.map(() => "sent"),
    );
    const { data: after } = await admin.from("campaigns").select("status").eq("id", campaignFastId).single();
    expect((after as { status: string }).status).toBe("completed");

    await page.reload();
    await expect(page.getByText("Sent", { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText(
      String(NAMES_OF_FAST.length),
      { timeout: 30_000 },
    );
    await page.screenshot({ path: path.join(EVIDENCE, "07-rapida-lista-inteira-numa-rodada.png"), fullPage: true });
  });
  test("the official number offers the broadcast; with each person's data it is locked, for the reason", async ({ page }) => {
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/campaigns/new");
    await page.locator("#nome").fill(`Broadcast E2E ${SUFFIX}`);
    await page.locator("#canal").selectOption(sessionId);
    await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: 30_000 });
    await page.locator("#modelo").selectOption(`${TEMPLATE}|pt_BR`);
    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("contact_first_name");
    await page.getByLabel("Origem: {{2}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{2}}", { exact: true }).fill("Cafeteira Elétrica");

    const speed = page.getByTestId("velocidade-da-campanha");
    const broadcast = speed.getByRole("radio", { name: "Broadcast" });
    await expect(broadcast).toBeVisible({ timeout: 30_000 });
    await expect(broadcast).toBeDisabled();
    await expect(page.getByTestId("broadcast-travado")).toContainText("{{1}}");
    await page.screenshot({ path: path.join(EVIDENCE, "08-broadcast-travado-com-nome.png"), fullPage: true });

    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{1}}", { exact: true }).fill("amiga");
    await expect(broadcast).toBeEnabled();
    await broadcast.check();
    await expect(page.getByTestId("broadcast-travado")).toHaveCount(0);
    await expect(page.getByTestId("broadcast-texto-fixo")).toContainText("«amiga»");
    await expect(page.getByTestId("broadcast-texto-fixo")).toContainText("«Cafeteira Elétrica»");
    await expect(page.locator("#intervalo")).toHaveCount(0);
    await expect(page.locator("#teto")).toHaveCount(0);
    await expect(page.locator("#teto-hora")).toHaveCount(0);
    await expect(page.locator("#janela-inicio")).toBeVisible();
    await expect(page.getByTestId("broadcast-teto")).toContainText("teto diário do número");
    await expect(page.getByTestId("broadcast-parar")).toContainText("cancelando a campanha inteira");
    await page.screenshot({ path: path.join(EVIDENCE, "09-broadcast-escolhido-texto-fixo.png"), fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    const inPhone = await page.evaluate(() => ({ rolavel: document.documentElement.scrollWidth, tela: document.documentElement.clientWidth }));
    expect(inPhone.rolavel).toBeLessThanOrEqual(inPhone.tela);
    await page.screenshot({ path: path.join(EVIDENCE, "09-broadcast-escolhido-375px.png"), fullPage: true });
  });

  test("⭐ broadcast: the list goes to the provider in a call and the report returns to the campaign", async ({ page }) => {
    test.skip(!HAS_DOUBLE, `precisa do dublê do provedor: ZERNIO_API_BASE_URL=${URL_OF_DOUBLE} ZERNIO_ACCOUNT_ID=${ACCOUNT}`);
    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/campaigns/new");

    await page.locator("#nome").fill(`Broadcast E2E ${SUFFIX}`);
    await page.locator("#canal").selectOption(sessionId);
    await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: 30_000 });
    await page.locator("#modelo").selectOption(`${TEMPLATE}|pt_BR`);
    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{1}}", { exact: true }).fill("amiga");
    await page.getByLabel("Origem: {{2}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{2}}", { exact: true }).fill("Cafeteira Elétrica");
    await page.getByLabel("With any of these tags").fill(LABEL_BROADCAST);
    await page.getByTestId("velocidade-da-campanha").getByRole("radio", { name: "Broadcast" }).check();
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    campaignBroadcastId = page.url().split("/").pop()!;
    const { data: saves } = await admin.from("campaigns").select("velocidade").eq("id", campaignBroadcastId).single();
    expect((saves as { velocidade: string }).velocidade).toBe("transmissao");

    await page.getByRole("button", { name: "Prepare list" }).click();
    await expect(page.getByRole("button", { name: "Start sending" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Start sending" }).click();
    await expect(page.getByText(/Broadcast: a lista inteira vai para o provedor de uma vez/)).toBeVisible();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect
      .poll(async () => {
        const { data: date } = await admin.from("campaigns").select("status").eq("id", campaignBroadcastId).single();
        return (date as { status: string } | null)?.status;
      }, { timeout: 30_000 })
      .toBe("running");

    const round = () =>
      page.request.post("/api/v1/cron/campaign-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });

    const before = received.length;
    const tick = await round();
    expect(tick.ok(), `rodada: ${tick.status()} ${await tick.text()}`).toBe(true);
    const ofValue = received.slice(before);
    expect(ofValue.filter((r) => r.caminho === "/v1/inbox/conversations")).toHaveLength(0);
    const create = ofValue.find((r) => r.metodo === "POST" && r.caminho === "/v1/broadcasts")!;
    expect(create.corpo).toMatchObject({
      profileId: "PERFIL-E2E",
      accountId: ACCOUNT,
      platform: "whatsapp",
      template: {
        name: TEMPLATE,
        language: "pt_BR",
        components: expect.arrayContaining([
          { type: "header", parameters: [{ type: "image", image: { link: IMAGE_SAVES } }] },
          { type: "body", parameters: [{ type: "text", text: "amiga" }, { type: "text", text: "Cafeteira Elétrica" }] },
        ]),
      },
    });
    expect(transmission.telefones.sort()).toEqual(NAMES_OF_BROADCAST.map((_, i) => `+55117${SUFFIX}${i}`).sort());
    expect(ofValue.some((r) => r.metodo === "POST" && r.caminho === `/v1/broadcasts/${TRANSMISSION}/send`)).toBe(true);

    const { data: delivered } = await admin
      .from("campaigns")
      .select("provider_broadcast_id")
      .eq("id", campaignBroadcastId)
      .single();
    expect((delivered as { provider_broadcast_id: string }).provider_broadcast_id).toBe(TRANSMISSION);

    const tick2 = await round();
    expect(tick2.ok(), `rodada 2: ${tick2.status()} ${await tick2.text()}`).toBe(true);
    const { data: recipients } = await admin
      .from("campaign_recipients")
      .select("status, sent_at, delivered_at")
      .eq("campaign_id", campaignBroadcastId);
    const list = (recipients ?? []) as Array<{ status: string; sent_at: string | null; delivered_at: string | null }>;
    expect(list.map((d) => d.status)).toEqual(NAMES_OF_BROADCAST.map(() => "delivered"));
    expect(list.every((d) => d.sent_at && d.delivered_at)).toBe(true);
    const { data: after } = await admin.from("campaigns").select("status").eq("id", campaignBroadcastId).single();
    expect((after as { status: string }).status).toBe("completed");

    await page.reload();
    await expect(page.getByText("Delivered", { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText(
      String(NAMES_OF_BROADCAST.length),
      { timeout: 30_000 },
    );
    await page.screenshot({ path: path.join(EVIDENCE, "10-broadcast-entregue-pelo-relatorio.png"), fullPage: true });
  });

  test("⭐ broadcast: above the ceiling pauses before creating, and whoever leaves the list during the pause does not receive it when it is resumed", async ({ page }) => {
    test.skip(!HAS_DOUBLE, `precisa do dublê do provedor: ZERNIO_API_BASE_URL=${URL_OF_DOUBLE} ZERNIO_ACCOUNT_ID=${ACCOUNT}`);
    const phones = NAMES_OF_RESUME.map((_, i) => `+55116${SUFFIX}${i}`);
    const round = async () => {
      const r = await page.request.post("/api/v1/cron/campaign-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });
      expect(r.ok(), `rodada: ${r.status()} ${await r.text()}`).toBe(true);
    };
    const ofCampaign = async (): Promise<{ status: string; failure_code: string | null; provider_broadcast_id: string | null }> => {
      const { data: date } = await admin
        .from("campaigns")
        .select("status, failure_code, provider_broadcast_id")
        .eq("id", campaignResumeId)
        .single();
      return date as { status: string; failure_code: string | null; provider_broadcast_id: string | null };
    };
    const resumeByScreen = async () => {
      await page.reload();
      await page.getByRole("button", { name: "Resume", exact: true }).click();
      await expect.poll(async () => (await ofCampaign()).status, { timeout: 30_000 }).toBe("running");
    };
    const ceilingOfNumber = async (ceiling: number) => {
      const { error } = await admin.from("channel_sessions").update({ daily_message_limit: ceiling }).eq("id", sessionId);
      if (error) throw new Error(`teto do número: ${error.message}`);
    };

    await login(page, creds.users.manager!.email, creds.password);
    await page.goto("/app/campaigns/new");
    await page.locator("#nome").fill(`Broadcast retomada E2E ${SUFFIX}`);
    await page.locator("#canal").selectOption(sessionId);
    await expect(page.getByTestId("modelo-da-campanha")).toBeVisible({ timeout: 30_000 });
    await page.locator("#modelo").selectOption(`${TEMPLATE}|pt_BR`);
    await page.getByLabel("Origem: {{1}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{1}}", { exact: true }).fill("amiga");
    await page.getByLabel("Origem: {{2}}", { exact: true }).selectOption("fixed");
    await page.getByLabel("Texto fixo: {{2}}", { exact: true }).fill("Cafeteira Elétrica");
    await page.getByLabel("With any of these tags").fill(LABEL_RESUME);
    await page.getByTestId("velocidade-da-campanha").getByRole("radio", { name: "Broadcast" }).check();
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/, { timeout: 60_000 });
    campaignResumeId = page.url().split("/").pop()!;
    await page.getByRole("button", { name: "Prepare list" }).click();
    await expect(page.getByRole("button", { name: "Start sending" })).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Start sending" }).click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect.poll(async () => (await ofCampaign()).status, { timeout: 30_000 }).toBe("running");

    await ceilingOfNumber(2);
    const beforeOfCeiling = received.length;
    await round();
    expect(received.slice(beforeOfCeiling).filter((r) => r.metodo === "POST" && r.caminho === "/v1/broadcasts")).toHaveLength(0);
    expect(await ofCampaign()).toMatchObject({ status: "paused", failure_code: "transmissao_acima_do_teto" });
    await page.reload();
    await expect(page.getByText(/Último problema: A lista inteira não cabe no teto diário deste número/)).toBeVisible({ timeout: 30_000 });
    const optionBroadcast = page.getByTestId("velocidade-da-campanha").getByRole("radio", { name: "Broadcast" });
    await expect(optionBroadcast).toBeChecked({ timeout: 30_000 });
    await page.screenshot({ path: path.join(EVIDENCE, "11-broadcast-acima-do-teto.png"), fullPage: true });

    await ceilingOfNumber(100_000);
    await resumeByScreen();
    transmission.recusarOEnvio = true;
    await round();
    expect(await ofCampaign()).toMatchObject({ status: "paused", failure_code: "transmissao_http_503" });
    const draft = transmission.id;
    expect([...transmission.telefones].sort()).toEqual([...phones].sort());

    const { error: errorOptOut } = await admin
      .from("contacts")
      .update({ is_blocked: true })
      .eq("organization_id", creds.org_id)
      .eq("phone_number", phones[0]!);
    if (errorOptOut) throw new Error(`opt-out: ${errorOptOut.message}`);

    await resumeByScreen();
    const beforeOfResume = received.length;
    await round();
    const ofResume = received.slice(beforeOfResume);
    expect(ofResume.some((r) => r.metodo === "DELETE" && r.caminho === `/v1/broadcasts/${draft}`)).toBe(true);
    expect(ofResume.some((r) => r.caminho.endsWith("/send"))).toBe(false);
    await round();
    expect(transmission.id).not.toBe(draft);
    expect([...transmission.telefones].sort()).toEqual(phones.slice(1).sort());
    expect(received.filter((r) => r.caminho === `/v1/broadcasts/${transmission.id}/send`)).toHaveLength(1);
    expect((await ofCampaign()).provider_broadcast_id).toBe(transmission.id);

    await page.reload();
    await expect(page.getByTestId("broadcast-entregue")).toBeVisible({ timeout: 30_000 });
    await expect(optionBroadcast).toBeChecked({ timeout: 30_000 });
    await expect(optionBroadcast).toBeDisabled();

    await round();
    expect((await ofCampaign()).status).toBe("completed");
    const { data: end } = await admin
      .from("campaign_recipients")
      .select("status, recipient_address")
      .eq("campaign_id", campaignResumeId);
    const byPhone = new Map(((end ?? []) as Array<{ status: string; recipient_address: string }>).map((d) => [d.recipient_address, d.status]));
    expect(byPhone.get(phones[0]!)).toBe("opted_out");
    expect(byPhone.get(phones[1]!)).toBe("delivered");
    expect(byPhone.get(phones[2]!)).toBe("delivered");

    await page.reload();
    await expect(page.getByText("Delivered", { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText("2", { timeout: 30_000 });
    await page.screenshot({ path: path.join(EVIDENCE, "12-broadcast-retomada-sem-quem-saiu.png"), fullPage: true });
    await page.setViewportSize({ width: 375, height: 800 });
    await page.reload();
    await expect(page.getByText("Delivered", { exact: true }).locator("xpath=following-sibling::p[1]")).toHaveText("2", { timeout: 30_000 });
    const larguras = await page.evaluate(() => ({ rolavel: document.documentElement.scrollWidth, tela: document.documentElement.clientWidth }));
    expect(larguras.rolavel).toBeLessThanOrEqual(larguras.tela);
    await page.screenshot({ path: path.join(EVIDENCE, "13-broadcast-retomada-375px.png"), fullPage: true });
  });
});


test("text campaign prepares the reservation and the data filled by the same screen flow", async ({ page }) => {
  test.setTimeout(150_000);
  const { randomUUID } = await import("node:crypto");
  const { credenciaisSupabaseDeTeste: credentialsSupabaseOfTeste } = await import("../../scripts/lib/env-de-teste");
  const { loginComoAdmin: loginHowAdmin, lerCreds: readCreds } = await import("./helpers/login-admin");
  const environment = credentialsSupabaseOfTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(environment.url).hostname);
  const db = createClient(environment.url, environment.serviceRole, { auth: { persistSession: false } });
  const cc = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  const suffix = randomUUID().slice(0, 8);
  const name = `Reserva campanha ${suffix}`;
  const label = `reserva-${suffix}`;
  let channel = "";
  let campaign = "";
  const contacts: string[] = [];
  try {
    const session = await db.from("channel_sessions").insert({ organization_id: cc.org_id, display_name: name, waha_session_name: `reserva-${suffix}`, status: "WORKING", webhook_secret_encrypted: "\\x00" }).select("id").single();
    expect(session.error).toBeNull();
    channel = session.data!.id as string;
    for (const [i, person] of ["Carla Souza", null].entries()) {
      const contact = await db.from("contacts").insert({ organization_id: cc.org_id, name: person, display_name: null, phone_number: `+551197${Date.now().toString().slice(-6)}${i}`, tags: [label] }).select("id").single();
      expect(contact.error).toBeNull();
      contacts.push(contact.data!.id as string);
    }
    await loginHowAdmin(page, readCreds());
    await page.goto("/app/campaigns/new");
    await page.locator("#nome").fill(name);
    await page.locator("#canal").selectOption(channel);
    await expect(page.getByText('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')).toBeVisible();
    await page.getByRole("textbox", { name: "Message text" }).fill('Oi {{primeiro_nome|"aluno"}}!');
    await page.getByLabel("With any of these tags").fill(label);
    await page.getByRole("button", { name: "See how many people" }).click();
    await expect(page.getByText(/2\s*podem receber/)).toBeVisible();
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/app\/campaigns\/[0-9a-f-]{36}$/);
    campaign = page.url().split("/").pop()!;
    await page.getByRole("button", { name: "Prepare list" }).click();
    await expect(page.getByRole("button", { name: "Send test" })).toBeVisible();
    const snapshot = await db.from("campaign_recipients").select("rendered_body, status").eq("organization_id", cc.org_id).eq("campaign_id", campaign);
    expect(snapshot.error).toBeNull();
    expect(snapshot.data?.map((r) => r.rendered_body).sort()).toEqual(["Oi Carla!", "Oi aluno!"]);
    expect(snapshot.data?.map((r) => r.status)).toEqual(["pending", "pending"]);
    fs.mkdirSync("evidence/antigos-core-3405", { recursive: true });
    await page.screenshot({ path: "evidence/antigos-core-3405/campanha-preparada.png", fullPage: true });
  } finally {
    const errors: boolean[] = [];
    for (const [table, column, value] of [
      ["campaign_recipients", "campaign_id", campaign], ["campaigns", "name", name],
      ...contacts.map((id) => ["contacts", "id", id]), ["channel_sessions", "id", channel],
    ]) {
      if (!value) continue;
      try {
        const { error } = await db.from(table!).delete().eq("organization_id", cc.org_id).eq(column!, value!);
        errors.push(error !== null);
      } catch { errors.push(true); }
    }
    expect(errors.every((errorLocal) => !errorLocal), "limpeza da fixture da campanha").toBe(true);
  }
});
