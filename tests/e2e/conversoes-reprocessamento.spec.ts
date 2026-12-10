import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { expect, test } from "./helpers/test";
import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 60_000 });

const { url, serviceRole } = testSupabaseCredentials();
const admin = createClient<Database>(url, serviceRole, { auth: { persistSession: false } });

test("conversions: installation without credentials explains the absence and allows you to reprocess an issue", async ({
  page,
}, testInfo) => {
  const creds = await loginAsAdmin(page, readCredentials());
  const { data: users, error: usersError } = await admin.auth.admin.listUsers();
  if (usersError) throw usersError;
  const user = users.users.find((u) => u.email === creds.users.admin!.email);
  if (!user) throw new Error("Admin de teste ausente");
  const { data: memberLocal, error: memberError } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();
  if (memberError) throw memberError;
  const org = memberLocal.organization_id;
  const pipeline = randomUUID(),
    stage = randomUUID(),
    lead = randomUUID();
  const titulo = `Venda teste ${lead}`;
  try {
    const { error: p } = await admin.from("crm_pipelines").insert({
      id: pipeline,
      organization_id: org,
      name: "Conversões teste",
      slug: `conversoes-${pipeline.slice(0, 8)}`,
    });
    if (p) throw p;
    const { error: s } = await admin.from("crm_stages").insert({
      id: stage,
      organization_id: org,
      pipeline_id: pipeline,
      name: "Won",
      slug: "ganho",
      position: 1,
      is_won: true,
    });
    if (s) throw s;
    const { error: l } = await admin.from("crm_leads").insert({
      id: lead,
      organization_id: org,
      pipeline_id: pipeline,
      stage_id: stage,
      title: titulo,
      status: "won",
      closed_at: new Date().toISOString(),
      value_cents: 15000,
      currency: "BRL",
    });
    if (l) throw l;
    const { error: d } = await admin.from("ad_conversion_dispatches").insert({
      organization_id: org,
      lead_id: lead,
      platform: "google_ads",
      event_name: "Purchase",
      status: "error",
      reason: "sem_conexao",
      value_cents: 15000,
    });
    if (d) throw d;
    await page.goto("/app/settings/conversoes");
    await expect(page.getByRole("heading", { name: "Conversions", exact: true })).toBeVisible();
    await expect(page.getByTestId("google-ads-nao-configurado")).toBeVisible();
    await expect(page.getByText(/Aceite da API não confirma atribuição/)).toBeVisible();
    const rowLocal = page.getByRole("row").filter({ hasText: titulo });
    await expect(rowLocal.getByRole("cell", { name: "Google Ads", exact: true })).toBeVisible();
    const responseLocal = page.waitForResponse(
      (r) => r.url().endsWith(`/leads/${lead}/conversion/retry`) && r.request().method() === "POST",
    );
    await rowLocal.getByRole("button", { name: "Verify or try again", exact: true }).click();
    expect((await responseLocal).status()).toBe(200);
    await expect(
      page.getByText("Reprocessing scheduled. Track the result on this screen.").first(),
    ).toBeVisible();
    const { data: events, error: e } = await admin
      .from("event_log")
      .select("id")
      .eq("organization_id", org)
      .eq("entity_id", lead)
      .eq("event_type", "ad_conversion.retry_requested");
    if (e) throw e;
    expect(events).toHaveLength(1);
    await page.screenshot({
      path: testInfo.outputPath("conversoes-reprocessamento.png"),
      fullPage: true,
    });
  } finally {
    await admin.from("event_log").delete().eq("organization_id", org).eq("entity_id", lead);
    await admin.from("crm_leads").delete().eq("organization_id", org).eq("id", lead);
    await admin.from("crm_stages").delete().eq("organization_id", org).eq("id", stage);
    await admin.from("crm_pipelines").delete().eq("organization_id", org).eq("id", pipeline);
  }
});

test("Goal stage rules: without direct connection, appear when the sale goes through the conversation channel", async ({
  page,
}) => {
  const creds = await loginAsAdmin(page, readCredentials());
  const { data: users, error: usersError } = await admin.auth.admin.listUsers();
  if (usersError) throw usersError;
  const user = users.users.find((u) => u.email === creds.users.admin!.email);
  if (!user) throw new Error("Admin de teste ausente");
  const { data: memberLocal, error: memberError } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();
  if (memberError) throw memberError;
  const org = memberLocal.organization_id;
  const { data: connection, error: errorConnection } = await admin
    .from("ad_platform_connections")
    .select("organization_id")
    .eq("organization_id", org)
    .eq("platform", "meta_ads")
    .maybeSingle();
  if (errorConnection) throw errorConnection;
  expect(connection, "este caso exige uma organização sem conexão direta com a Meta").toBeNull();
  const { data: rowOrg, error: errorOrg } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org)
    .single();
  if (errorOrg) throw errorOrg;
  const original = rowOrg.settings ?? {};
  const object = typeof original === "object" && !Array.isArray(original) ? original : {};
  const conversions = object.conversions;
  const withKey = (enabled: boolean) => ({
    ...object,
    conversions: {
      ...(conversions && typeof conversions === "object" && !Array.isArray(conversions)
        ? conversions
        : {}),
      report_via_channel: enabled,
    },
  });
  const pipeline = randomUUID(),
    stage = randomUUID();
  const stageLocal = `Orçamento enviado ${stage.slice(0, 8)}`;
  const titulo = page.getByRole("heading", { name: "What each pipeline stage reports to Meta" });
  try {
    const { error: p } = await admin.from("crm_pipelines").insert({
      id: pipeline,
      organization_id: org,
      name: "Regras Meta teste",
      slug: `regras-meta-${pipeline.slice(0, 8)}`,
    });
    if (p) throw p;
    const { error: s } = await admin.from("crm_stages").insert({
      id: stage,
      organization_id: org,
      pipeline_id: pipeline,
      name: stageLocal,
      slug: `orcamento-${stage.slice(0, 8)}`,
      position: 1,
    });
    if (s) throw s;

    const { error: e1 } = await admin
      .from("organizations")
      .update({ settings: withKey(false) })
      .eq("id", org);
    if (e1) throw e1;
    await page.goto("/app/settings/conversoes");
    await expect(page.getByRole("heading", { name: "Conversions", exact: true })).toBeVisible();
    await expect(titulo).toHaveCount(0);

    const { error: e2 } = await admin
      .from("organizations")
      .update({ settings: withKey(true) })
      .eq("id", org);
    if (e2) throw e2;
    await page.reload();
    await expect(titulo).toBeVisible();
    await expect(page.getByText(stageLocal, { exact: true })).toBeVisible();
    await titulo.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: "evidence/meta-rules-through-channel/01-rules-visible-without-connection-direct.png",
      fullPage: true,
    });
  } finally {
    await admin.from("organizations").update({ settings: original }).eq("id", org);
    await admin.from("crm_stages").delete().eq("organization_id", org).eq("id", stage);
    await admin.from("crm_pipelines").delete().eq("organization_id", org).eq("id", pipeline);
  }
});

test("Google capture: configure from the screen, reload and take wbraid to the WhatsApp link", async ({
  page,
}, testInfo) => {
  const creds = await loginAsAdmin(page, readCredentials());
  const { data: users, error: usersError } = await admin.auth.admin.listUsers();
  if (usersError) throw usersError;
  const user = users.users.find((u) => u.email === creds.users.admin!.email);
  if (!user) throw new Error("Admin de teste ausente");
  const { data: memberLocal, error: memberError } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();
  if (memberError) throw memberError;
  const org = memberLocal.organization_id;
  const db = admin;
  const { data: previous, error: errorPrevious } = await db
    .from("google_ads_landing_pages")
    .select("*")
    .eq("organization_id", org)
    .maybeSingle();
  if (errorPrevious) throw errorPrevious;
  const click = `teste-${randomUUID()}`;
  let site: ReturnType<typeof createServer> | undefined;
  try {
    await page.goto("/app/settings/conversoes");
    const form = page.getByTestId("captura-google");
    await form.getByLabel("Which WhatsApp to send to", { exact: true }).fill("+5511999999999");
    await form
      .getByLabel("Text the person will send", { exact: true })
      .fill("Olá! Teste de origem. [ref:{token}]");
    const enabledLocal = form.getByRole("switch", { name: "Capture address on", exact: true });
    if ((await enabledLocal.getAttribute("aria-checked")) !== "true") await enabledLocal.click();
    await form.getByRole("button", { name: "Save capture address", exact: true }).click();
    await expect(page.getByText("Capture address saved.", { exact: true })).toBeVisible();
    await page.reload();
    await expect(form.getByLabel("Which WhatsApp to send to", { exact: true })).toHaveValue(
      "+5511999999999",
    );
    const link = (await form.locator("code").innerText()).trim();
    expect(new URL(link).origin).toBe(new URL(page.url()).origin);
    await page.screenshot({
      path: testInfo.outputPath("conversoes-captura-google.png"),
      fullPage: true,
    });
    let destination = "";
    await page.route(
      (url) => url.href.startsWith(`${link}?`),
      async (route) => {
        const responseLocal = await route.fetch({ maxRedirects: 0 });
        destination = responseLocal.headers()["location"] ?? "";
        await route.fulfill({
          status: 200,
          contentType: "text/html",
          body: "<h1>Destino WhatsApp de teste</h1>",
        });
      },
    );
    await page.context().route("https://wa.me/**", (route) => route.abort());
    const snippet = await page.getByTestId("script-do-site").locator("code").innerText();
    site = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        `<!doctype html><html><head>${snippet}</head><body><h1>Site de teste</h1><a href="/produto">Ver produto</a><a id="whatsapp" href="https://wa.me/5511999999999">WhatsApp</a></body></html>`,
      );
    });
    await new Promise<void>((resolves, reject) => {
      site!.once("error", reject);
      site!.listen(0, "127.0.0.1", resolves);
    });
    const address = site.address();
    if (!address || typeof address === "string") throw new Error("Site de teste sem porta");
    const asset = page.waitForResponse(
      (response) => response.url() === new URL("/rastreio/v1.js", link).href,
    );
    await page.goto(`http://127.0.0.1:${address.port}/?wbraid=${click}&email=nao-capturar`);
    expect((await asset).status()).toBe(200);
    await expect(page.locator("#whatsapp")).toHaveAttribute("href", `${link}?wbraid=${click}`);
    await page.getByRole("link", { name: "Ver produto", exact: true }).click();
    await expect(page.locator("#whatsapp")).toHaveAttribute("href", `${link}?wbraid=${click}`);
    await page.screenshot({
      path: testInfo.outputPath("script-site-origem-preservada.png"),
      fullPage: true,
    });
    await page.getByRole("link", { name: "WhatsApp", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Destino WhatsApp de teste", exact: true }),
    ).toBeVisible();
    expect(destination.startsWith("https://wa.me/5511999999999?")).toBe(true);
    const text = new URL(destination).searchParams.get("text");
    const token = text?.match(/\[ref:([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6})\]/)?.[1];
    expect(token).toBeTruthy();
    const { data: ref, error } = await db
      .from("google_ads_click_refs")
      .select("gclid,wbraid")
      .eq("organization_id", org)
      .eq("token", token!)
      .single();
    if (error) throw error;
    expect(ref).toEqual({ gclid: null, wbraid: click });
  } finally {
    if (site?.listening) {
      await new Promise<void>((resolves, reject) =>
        site!.close((error) => (error ? reject(error) : resolves())),
      );
    }
    await db.from("google_ads_click_refs").delete().eq("organization_id", org).eq("wbraid", click);
    if (previous) await db.from("google_ads_landing_pages").upsert(previous);
    else await db.from("google_ads_landing_pages").delete().eq("organization_id", org);
  }
});

test("named links: registration via screen, public capture and deactivation", async ({
  page,
}, testInfo) => {
  const creds = await loginAsAdmin(page, readCredentials());
  const { data: users, error: ue } = await admin.auth.admin.listUsers();
  if (ue) throw ue;
  const user = users.users.find((u) => u.email === creds.users.admin!.email);
  if (!user) throw new Error("Admin de teste ausente");
  const { data: member, error: me } = await admin
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", user.id)
    .limit(1)
    .single();
  if (me) throw me;
  const org = member.organization_id,
    name = `Link e2e ${randomUUID()}`;
  let id: string | undefined;
  try {
    await page.goto("/app/settings/conversoes?aba=links");
    const pane = page.getByTestId("links-rastreaveis");
    await pane.getByLabel("Name", { exact: true }).fill(name);
    await pane.getByLabel("WhatsApp with country code").fill("+5511999999999");
    await pane.getByLabel("Initial message").fill("Olá teste de link");
    await pane.getByRole("button", { name: "Save link", exact: true }).click();
    await expect(page.getByText("Link saved.", { exact: true })).toBeVisible();
    await page.reload();
    const row = pane.getByRole("row").filter({ hasText: name });
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(pane.getByLabel("Name", { exact: true })).toHaveValue(name);
    const { data: link, error: reads } = await admin
      .from("ad_tracking_links")
      .select("id")
      .eq("organization_id", org)
      .eq("name", name)
      .single();
    if (reads) throw reads;
    id = link.id;
    const response = await page.request.get(`/api/v1/rastreio/${id}?wbraid=e2e-${id}`, {
      maxRedirects: 0,
    });
    expect(response.status()).toBe(302);
    const dest = new URL(response.headers().location!);
    expect(dest.origin).toBe("https://wa.me");
    expect(dest.searchParams.get("text")).toMatch(/^Olá teste de link \[ref:[2-9A-HJ-NP-Z]{6}\]$/);
    await pane.getByLabel("Active link", { exact: true }).uncheck();
    await pane.getByRole("button", { name: "Save link", exact: true }).click();
    await expect(
      pane.getByText("This link is disabled and won't open WhatsApp. Turn it on and save to use it.", {
        exact: true,
      }),
    ).toBeVisible();
    expect((await page.request.get(`/api/v1/rastreio/${id}`, { maxRedirects: 0 })).status()).toBe(
      404,
    );
    await page.screenshot({ path: testInfo.outputPath("links-rastreaveis.png"), fullPage: true });
  } finally {
    if (id) {
      await admin
        .from("google_ads_click_refs")
        .delete()
        .eq("organization_id", org)
        .eq("tracking_link_id", id);
      await admin.from("ad_tracking_links").delete().eq("organization_id", org).eq("id", id);
    }
  }
});
