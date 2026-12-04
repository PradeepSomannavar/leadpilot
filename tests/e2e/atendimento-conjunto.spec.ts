import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";

import { esperarARevelacaoNasCargas, test, expect, esperarARevelacao, type Page, type BrowserContext } from "./helpers/test";

function environmentSintetico(appurl: string | undefined) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const receptor = process.env.WAHA_API_BASE_URL;
  if (!appurl || !url || !serviceRole || !receptor) throw new Error("Defina o app, Supabase e WAHA_API_BASE_URL da bancada sintética no ambiente.");
  for (const address of [appurl, url, receptor]) {
    const host = new URL(address).hostname;
    if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
      throw new Error("Esta prova só aceita Supabase e receptor locais.");
    }
  }
  return { appUrl: appurl, url, serviceRole, receptor: new URL(receptor) };
}

async function browse(page: Page, url: string) {
  await page.goto(url);
  await esperarARevelacao(page);
}

async function openOmenu(page: Page) {
  await page.getByTestId("menu-de-acoes").click();
  await page.getByTestId("menu-de-acoes-conteudo").waitFor({ state: "visible" });
}

test("invitation arrives in Minhas, allows response and revocation removes access without changing the owner", async ({ browser, baseURL }) => {
  test.setTimeout(180_000);
  const environment = environmentSintetico(baseURL);
  const db = createClient(environment.url, environment.serviceRole, { auth: { persistSession: false } });
  const prefix = randomUUID().slice(0, 8);
  const password = `Conjunto-${randomUUID()}!`;
  const name = `Cliente Conjunto ${prefix}`;
  const nameConvidada = `Convidada ${prefix}`;
  const evidence = "evidence/atendimento-conjunto-2848";
  const users: string[] = [];
  const contexts: BrowserContext[] = [];
  const organizations: string[] = [];
  const sends: string[] = [];
  const sessions: string[] = [];
  const receiver = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (p: Buffer) => parts.push(p));
    req.on("end", () => {
      const body = Buffer.concat(parts).toString();
      if (req.url?.includes("/sendText")) sends.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      const response = req.method === "GET" && req.url?.endsWith("/sessions")
        ? sessions.map((session) => ({ name: session, status: "WORKING" }))
        : { id: `conjunto-${randomUUID()}`, status: "WORKING" };
      res.end(JSON.stringify(response));
    });
  });
  await new Promise<void>((resolves, reject) => {
    receiver.once("error", reject);
    receiver.listen(Number(environment.receptor.port), environment.receptor.hostname.replace(/^\[|\]$/g, ""), resolves);
  });

  async function insert(table: string, dateLocal: Record<string, unknown>): Promise<string> {
    const { data: date, error } = await db.from(table).insert(dateLocal).select("id").single();
    if (error) throw new Error(`${table}: ${error.message}`);
    return date.id as string;
  }
  async function account(role: "manager" | "agent" | "viewer", label: string, org: string) {
    const email = `conjunto-${label}-${prefix}@invariant.test`;
    const { data: date, error } = await db.auth.admin.createUser({ email, password: password, email_confirm: true, user_metadata: { full_name: label === "convidada" ? nameConvidada : `${label} ${prefix}` } });
    if (error || !date.user) throw new Error("Não foi possível criar a conta sintética.");
    users.push(date.user.id);
    const bond = await db.from("user_organizations").insert({ organization_id: org, user_id: date.user.id, role: role, accepted_at: new Date().toISOString() });
    if (bond.error) throw new Error(bond.error.message);
    const context = await browser.newContext({ baseURL: environment.appUrl, viewport: { width: 1440, height: 1000 } });
    context.on("page", esperarARevelacaoNasCargas);
    contexts.push(context);
    const page = await context.newPage();
    await browse(page, "/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/app/);
    await esperarARevelacao(page);
    return { id: date.user.id, page };
  }
  async function capture(page: Page, file: string) {
    mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: `${evidence}/${file}.png`, fullPage: true });
  }

  try {
    const org = await insert("organizations", { slug: `conjunto-${prefix}`, display_name: `Conjunto ${prefix}`, legal_name: "Organização sintética", onboarded_at: new Date().toISOString(), settings: { visibility_mode: "own" }, interface_settings: { preset: "completa", bloquearAteAssumir: true } });
    organizations.push(org);
    const neighbor = await insert("organizations", { slug: `conjunto-vizinha-${prefix}`, display_name: "Vizinha sintética", legal_name: "Vizinha sintética", onboarded_at: new Date().toISOString(), settings: { visibility_mode: "own" } });
    organizations.push(neighbor);
    const manager = await account("manager", "gestor", org);
    const convidada = await account("agent", "convidada", org);
    const withoutinvitation = await account("agent", "sem-convite", org);
    const viewer = await account("viewer", "viewer", org);

    async function conversation(organization: string, displayName: string) {
      const session = `conjunto-${randomUUID()}`;
      sessions.push(session);
      const channel = await insert("channel_sessions", { organization_id: organization, waha_session_name: session, display_name: "Canal sintético", status: "WORKING", webhook_secret_encrypted: "\\x00" });
      const contact = await insert("contacts", { organization_id: organization, display_name: displayName, phone_number: "+5511999902542" });
      const id = await insert("conversations", { organization_id: organization, contact_id: contact, channel_session_id: channel, assigned_to_user_id: manager.id, assignee_kind: "user", status: "claimed", bot_silenced_until: "infinity", last_inbound_at: new Date().toISOString() });
      const message = await insert("messages", { organization_id: organization, conversation_id: id, contact_id: contact, channel_session_id: channel, direction: "inbound", type: "text", status: "received", body: `Contexto sintético ${prefix}`, sent_via: "external_device", sent_at: new Date().toISOString() });
      return { id, mensagem: message };
    }
    const main = await conversation(org, name);
    const other = await conversation(neighbor, "Cliente vizinho sintético");
    async function esperarcountMy(count: number) {
      await expect.poll(async () => {
        const response = await convidada.page.request.get("/api/v1/conversations/counts");
        expect(response.status()).toBe(200);
        const body = await response.json() as { data: { mine: number } };
        return body.data.mine;
      }).toBe(count);
    }
    await browse(manager.page, `/app/inbox?id=${main.id}`);
    await browse(convidada.page, "/app/inbox");
    await convidada.page.getByRole("tab", { name: /Minhas/ }).click();
    await esperarcountMy(0);
    await expect(convidada.page.getByRole("tab", { name: /Minhas/ })).toHaveText("Mine");
    await expect(convidada.page.getByText(name, { exact: true })).toHaveCount(0);
    expect((await convidada.page.request.get(`/api/v1/conversations/${main.id}`)).status()).toBe(404);

    async function invite() {
      await openOmenu(manager.page);
      await manager.page.getByTestId("convidar-participante").click();
      await manager.page.getByTestId("select-colega").click();
      await manager.page.getByRole("option", { name: nameConvidada, exact: true }).click();
      const response = manager.page.waitForResponse((r) => r.url().endsWith(`/conversations/${main.id}/participants`) && r.request().method() === "POST");
      await manager.page.getByTestId("confirmar-convite").click();
      expect((await response).status()).toBe(201);
    }
    await invite();
    const lineConvidada = convidada.page.locator(`[data-conversation-id="${main.id}"]`);
    await expect(lineConvidada).toBeVisible({ timeout: 15_000 });
    await esperarcountMy(1);
    await expect(convidada.page.getByRole("tab", { name: /Minhas/ })).toContainText("1");
    await lineConvidada.click();
    await expect(convidada.page.getByText(`Contexto sintético ${prefix}`, { exact: true })).toBeVisible();
    const box = convidada.page.getByPlaceholder("Write a message…", { exact: true });
    await expect(box).toBeEnabled();
    const areaDaresponse = await box.boundingBox();
    expect(areaDaresponse?.width).toBeGreaterThan(160);
    expect(areaDaresponse?.height).toBeGreaterThan(0);
    const responsetext = `Resposta conjunta ${prefix}`;
    await box.fill(responsetext);
    await box.press("Enter");
    await expect.poll(() => sends.filter((e) => e.includes(responsetext)).length).toBe(1);
    const sent = await db.from("messages").select("sent_by_user_id").eq("organization_id", org).eq("conversation_id", main.id).eq("body", responsetext).single();
    expect(sent.error).toBeNull();
    expect(sent.data?.sent_by_user_id).toBe(convidada.id);
    expect((await convidada.page.request.post(`/api/v1/conversations/${main.id}/close`, { data: {} })).status()).toBe(403);
    expect((await convidada.page.request.patch(`/api/v1/conversations/${main.id}`, { data: { status: "closed" } })).status()).toBe(403);
    await capture(convidada.page, "01-convidada-responde-sem-assumir");

    await browse(withoutinvitation.page, "/app/inbox");
    await withoutinvitation.page.getByRole("tab", { name: /Minhas/ }).click();
    await expect(withoutinvitation.page.getByText(name, { exact: true })).toHaveCount(0);
    expect((await withoutinvitation.page.request.get(`/api/v1/conversations/${main.id}`)).status()).toBe(404);
    expect((await withoutinvitation.page.request.post("/api/v1/messages", { data: { conversation_id: main.id, type: "text", body: "Sem convite não envia" } })).status()).toBe(404);
    await browse(viewer.page, `/app/inbox?id=${main.id}`);
    await expect(viewer.page.getByText(`Contexto sintético ${prefix}`, { exact: true })).toBeVisible();
    await openOmenu(viewer.page);
    await expect(viewer.page.getByTestId("convidar-participante")).toHaveCount(0);
    await viewer.page.keyboard.press("Escape");
    expect((await viewer.page.request.post("/api/v1/messages", { data: { conversation_id: main.id, type: "text", body: "Viewer não envia" } })).status()).toBe(403);
    for (const person of [manager, convidada, withoutinvitation, viewer]) {
      expect((await person.page.request.get(`/api/v1/conversations/${other.id}`)).status()).toBe(404);
    }
    await capture(viewer.page, "02-viewer-leitura");
    await capture(withoutinvitation.page, "03-sem-convite");

    const managementOfParticipant = manager.page.getByRole("button", { name: `Quem participa desta conversa: ${nameConvidada}`, exact: true });
    const areaOfGesto = await managementOfParticipant.boundingBox();
    expect(areaOfGesto?.width).toBeGreaterThanOrEqual(44);
    expect(areaOfGesto?.height).toBeGreaterThanOrEqual(44);
    await managementOfParticipant.click();
    await manager.page.getByRole("menuitem", { name: "Remove participant", exact: true }).click();
    await expect(lineConvidada).toHaveCount(0, { timeout: 15_000 });
    await esperarcountMy(0);
    await expect(convidada.page.getByRole("tab", { name: /Minhas/ })).toHaveText("Mine");
    await expect(convidada.page.getByText("Conversation not found or outside your access.", { exact: true })).toBeVisible();
    expect((await convidada.page.request.get(`/api/v1/conversations/${main.id}`)).status()).toBe(404);
    expect((await convidada.page.request.post("/api/v1/messages", { data: { conversation_id: main.id, type: "text", body: "Convite revogado não envia" } })).status()).toBe(404);
    await invite();
    await expect(lineConvidada).toBeVisible({ timeout: 15_000 });
    const links = await db.from("conversation_participants").select("id, left_at").eq("organization_id", org).eq("conversation_id", main.id).eq("user_id", convidada.id);
    expect(links.error).toBeNull();
    expect(links.data).toHaveLength(1);
    expect(links.data?.[0]?.left_at).toBeNull();
    const current = await db.from("conversations").select("assigned_to_user_id, status").eq("organization_id", org).eq("id", main.id).single();
    expect(current.error).toBeNull();
    expect(current.data?.assigned_to_user_id).toBe(manager.id);
    expect(current.data?.status).toBe("claimed");
    const audit = await db.from("api_audit_log").select("action").eq("organization_id", org).eq("resource_id", main.id).in("action", ["conversation.invited", "conversation.participant_removed"]);
    expect(audit.error).toBeNull();
    expect(audit.data?.filter((a) => a.action === "conversation.invited")).toHaveLength(2);
    expect(audit.data?.filter((a) => a.action === "conversation.participant_removed")).toHaveLength(1);
    expect(sends.filter((e) => e.includes(responsetext))).toHaveLength(1);
    await capture(manager.page, "04-gestor-reconvida-dono-preservado");
  } finally {
    await Promise.all(contexts.map((c) => c.close()));
    await new Promise<void>((resolves) => receiver.close(() => resolves()));
    for (const org of organizations.reverse()) await db.from("organizations").delete().eq("id", org);
    for (const id of users) await db.auth.admin.deleteUser(id);
  }
});
