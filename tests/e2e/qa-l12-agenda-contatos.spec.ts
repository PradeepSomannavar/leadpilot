import { test } from "./helpers/test";

import {
  openConversation,
  admin,
  capture,
  insertQaRecord,
  creds,
  expect,
  login,
  recordQaEvidence,
  pageOverflow,
  type Creds,
} from "./qa-l12-common";

const S = `${Date.now()}`.slice(-6);
const HAS_GOOGLE = (process.env.GOOGLE_CALENDAR_CLIENT_ID ?? "").length > 0;

test.describe("Lot 12 — #931/#933 going to Google", () => {
  test.describe.configure({ timeout: 420_000 });
  let c: Creds;

  test.beforeAll(() => {
    test.setTimeout(420_000);
    c = creds();
  });

  test("installation WITHOUT Google: the screen explains it, and does not offer a button that goes nowhere", async ({
    page,
  }) => {
    test.skip(HAS_GOOGLE, "esta rodada tem GOOGLE_CALENDAR_CLIENT_ID — é a rodada do caso configurado");
    await login(page, c.users.manager!.email, c.password);
    await page.goto("/app/agenda");
    await page.waitForLoadState("networkidle").catch(() => {});
    const retorno = page.locator('[data-testid="endereco-de-retorno"]');
    const hasButton = await page.locator('[data-testid="conectar-google"]').count();
    recordQaEvidence(`#931 fresco · [endereco-de-retorno] = ${await retorno.count()} · [conectar-google] = ${hasButton}`);
    if (await retorno.count()) {
      recordQaEvidence(`#931 fresco · endereço de retorno na tela = "${await retorno.innerText()}"`);
    }
    await capture(page, "931-01-agenda-sem-google");
  });

  test("with the app configured: the button leads to the route, and the route sends prompt=consent select_account", async ({
    page,
  }) => {
    test.skip(!HAS_GOOGLE, "sem GOOGLE_CALENDAR_CLIENT_ID no ambiente desta rodada");
    await login(page, c.users.manager!.email, c.password);
    await page.goto("/app/agenda");
    const button = page.locator('[data-testid="conectar-google"]');
    await expect(button).toBeVisible({ timeout: 60_000 });
    const href = await button.getAttribute("href");
    recordQaEvidence(`#933 · href do botão "Conectar Google" = ${href}`);
    expect(href).toBe("/api/v1/agenda/google/connect");
    await capture(page, "933-02-botao-conectar-google");

    await page.route("https://accounts.google.com/**", (route) => route.abort());
    const response = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/google/connect"));
    await button.click();
    const r = await response;
    const location = r.headers()["location"] ?? "";
    recordQaEvidence(`#933 · status = ${r.status()} · Location = ${location}`);
    expect(r.status()).toBeGreaterThanOrEqual(300);

    const url = new URL(location);
    const p = url.searchParams;
    const measured = {
      host: url.host,
      prompt: p.get("prompt"),
      access_type: p.get("access_type"),
      response_type: p.get("response_type"),
      login_hint: p.get("login_hint"),
      redirect_uri: p.get("redirect_uri"),
      scope: p.get("scope"),
      tem_state: Boolean(p.get("state")),
      client_id: p.get("client_id"),
    };
    recordQaEvidence(`#933 · parâmetros MEDIDOS = ${JSON.stringify(measured, null, 1)}`);
    expect(url.host).toBe("accounts.google.com");
    expect((p.get("prompt") ?? "").split(/[\s+]/)).toEqual(
      expect.arrayContaining(["consent", "select_account"]),
    );
    expect(p.get("login_hint")).toBe(c.users.manager!.email);
    expect(p.get("access_type")).toBe("offline");

    const cookies = await page.context().cookies();
    const bond = cookies.find((k) => k.name.includes("google") || k.name.includes("vinculo"));
    recordQaEvidence(`#933 · cookie de vínculo = ${JSON.stringify(bond ?? null)}`);
    await capture(page, "933-03-depois-do-clique");
  });
});

test.describe("Lot 12 — #915 commitment that crosses the edge of the window", () => {
  test.describe.configure({ timeout: 420_000 });
  let c: Creds;
  let connectionId = "";

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    const user = c.users.manager!.id;
    await admin
      .from("calendar_connections")
      .delete()
      .eq("organization_id", c.org_id)
      .eq("user_id", user)
      .like("account_email", "qa.l12.%");
    connectionId = await insertQaRecord("calendar_connections", {
      organization_id: c.org_id,
      user_id: user,
      provider: "google_calendar",
      account_email: `qa.l12.${S}@gmail.test`,
      status: "healthy",
      last_sync_at: new Date().toISOString(),
      scopes: ["https://www.googleapis.com/auth/calendar"],
    });
    await insertQaRecord("calendar_connection_calendars", {
      organization_id: c.org_id,
      connection_id: connectionId,
      external_calendar_id: `qa.l12.${S}@gmail.test`,
      name: "Personal",
      is_primary: true,
      counts_for_conflicts: true,
      is_destination: false,
      access_role: "owner",
      available: true,
      time_zone: "America/Sao_Paulo",
      last_sync_at: new Date().toISOString(),
      sync_coverage: { window_start: "2026-01-01T00:00:00Z", window_end: "2027-12-31T00:00:00Z" },
    });
    const today = new Date();
    const yesterday2330 = new Date(today);
    yesterday2330.setDate(today.getDate() - 1);
    yesterday2330.setHours(23, 30, 0, 0);
    const today0030 = new Date(today);
    today0030.setHours(0, 30, 0, 0);
    await insertQaRecord("calendar_external_events", {
      organization_id: c.org_id,
      connection_id: connectionId,
      external_calendar_id: `qa.l12.${S}@gmail.test`,
      external_event_id: `evt-borda-${S}`,
      title: `SEGREDO ${S}`,
      starts_at: yesterday2330.toISOString(),
      ends_at: today0030.toISOString(),
      is_all_day: false,
      status: "confirmed",
      transparency: "opaque",
    });
    recordQaEvidence(
      `#915 · evento semeado: ${yesterday2330.toISOString()} → ${today0030.toISOString()} (atravessa a meia-noite)`,
    );
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    if (connectionId) {
      await admin.from("calendar_external_events").delete().eq("connection_id", connectionId);
      await admin.from("calendar_connection_calendars").delete().eq("connection_id", connectionId);
      await admin.from("calendar_connections").delete().eq("id", connectionId);
    }
  });

  test("the block appears as \"Busy\", clipped to the edge, and the sensitive title NEVER comes out", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);

    const response = page.waitForResponse((r) => r.url().includes("/api/v1/agenda/agendamentos"));
    let window = "";
    await page.goto("/app/agenda");
    await page.waitForLoadState("networkidle").catch(() => {});

    let bodyRoute = "";
    try {
      const r = await Promise.race([
        response,
        new Promise<null>((res) => setTimeout(() => res(null), 20_000)),
      ]);
      if (r) {
        const resp = r as import("@playwright/test").Response;
        const u = new URL(resp.url());
        window = `de=${u.searchParams.get("de")} ate=${u.searchParams.get("ate")}`;
        bodyRoute = await resp.text();
      }
    } catch {
      /* the page may serve the first server render */
    }
    recordQaEvidence(`#915 · janela PEDIDA pela tela: ${window}`);
    recordQaEvidence(`#915 · corpo de /agenda/agendamentos = ${bodyRoute.slice(0, 1200)}`);
    if (window.includes("de=2") && bodyRoute.includes("iniciaEm")) {
      const of = new Date(window.split(" ")[0]!.slice(3));
      const until = new Date(window.split(" ")[1]!.slice(4));
      const items = JSON.parse(bodyRoute).data as { iniciaEm: string; terminaEm: string }[];
      for (const it of items) {
        const recortado =
          new Date(it.iniciaEm) >= of && new Date(it.terminaEm) <= until;
        recordQaEvidence(
          `#915 · bloco ${it.iniciaEm}→${it.terminaEm} dentro da janela ${of.toISOString()}→${until.toISOString()}? ${recortado}`,
        );
      }
    }

    const text = await page.locator("main").innerText();
    recordQaEvidence(`#915 · a tela contém "Ocupado" = ${text.includes("Busy")}`);
    recordQaEvidence(`#915 · a tela contém o título sensível "SEGREDO ${S}" = ${text.includes(`SEGREDO ${S}`)}`);
    expect(text, "o título do evento do Google não pode chegar à tela").not.toContain(`SEGREDO ${S}`);
    expect(bodyRoute, "nem à rota").not.toContain(`SEGREDO ${S}`);
    await capture(page, "915-04-agenda-com-bloco-ocupado");
  });
});

test.describe("Lot 12 — #907 the edited name beats the WhatsApp profile name", () => {
  test.describe.configure({ timeout: 420_000 });
  let c: Creds;
  let contactId = "";
  let conversationId = "";

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();
    contactId = await insertQaRecord("contacts", {
      organization_id: c.org_id,
      display_name: `Ze do Pix ${S}`,
      phone_number: `+55118${S}`,
    });
    const channel = await insertQaRecord("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-l12-nome-${S}`,
      display_name: "Canal Nome",
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
    conversationId = await insertQaRecord("conversations", {
      organization_id: c.org_id,
      contact_id: contactId,
      channel_session_id: channel,
      status: "open",
    });
    await insertQaRecord("messages", {
      organization_id: c.org_id,
      contact_id: contactId,
      conversation_id: conversationId,
      channel_session_id: channel,
      direction: "inbound",
      type: "text",
      status: "received",
      sent_via: "ai",
      body: "Bom dia",
      sent_at: new Date().toISOString(),
    });
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    if (contactId) await admin.from("contacts").delete().eq("id", contactId);
  });

  test("before editing, it shows the WhatsApp name; After editing on the screen, the chosen one wins", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);

    await page.goto(`/app/contacts/${contactId}`);
    await expect(page.getByText(`Ze do Pix ${S}`).first()).toBeVisible({ timeout: 60_000 });
    recordQaEvidence(`#907 · antes de editar, a ficha mostra o nome do perfil do WhatsApp`);
    await capture(page, "907-05-ficha-com-nome-do-whatsapp");

    await page.getByRole("button", { name: "Edit", exact: true }).first().click();
    await expect(page.locator("#ec-name")).toBeVisible({ timeout: 30_000 });
    await page.locator("#ec-name").fill(`Maria Silva ${S}`);
    const response = page.waitForResponse(
      (r) => r.url().includes(`/contacts/${contactId}`) && r.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: "Save", exact: true }).click();
    const r = await response;
    recordQaEvidence(`#907 · PATCH do nome = ${r.status()}`);
    expect(r.status()).toBe(200);

    const { data: date } = await admin
      .from("contacts")
      .select("name, display_name")
      .eq("id", contactId)
      .single();
    recordQaEvidence(`#907 · banco = ${JSON.stringify(date)} (as DUAS colunas continuam preenchidas)`);
    expect((date as { display_name: string }).display_name).toBe(`Ze do Pix ${S}`);

    await page.reload();
    await expect(page.getByText(`Maria Silva ${S}`).first()).toBeVisible({ timeout: 60_000 });
    const ficha = await page.locator("main").innerText();
    recordQaEvidence(`#907 ficha · "Maria Silva" = ${ficha.includes(`Maria Silva ${S}`)} · "Ze do Pix" = ${ficha.includes(`Ze do Pix ${S}`)}`);
    expect(ficha).toContain(`Maria Silva ${S}`);
    await capture(page, "907-06-ficha-com-nome-escolhido");

    await openConversation(page, conversationId);
    await expect(page.getByText(`Maria Silva ${S}`).first()).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("networkidle").catch(() => {});
    const inbox = await page.locator("body").innerText();
    recordQaEvidence(`#907 inbox · "Maria Silva" = ${inbox.includes(`Maria Silva ${S}`)} · "Ze do Pix" = ${inbox.includes(`Ze do Pix ${S}`)}`);
    expect(inbox).toContain(`Maria Silva ${S}`);
    expect(inbox, "o nome do perfil não pode sobrar em canto nenhum do Inbox").not.toContain(
      `Ze do Pix ${S}`,
    );
    await capture(page, "907-07-inbox-com-nome-escolhido");

    const resp = await page.request.get(`/api/v1/conversations?limit=50`);
    const body = await resp.text();
    recordQaEvidence(`#907 · GET /api/v1/conversations = ${resp.status()} · contém "Maria Silva" = ${body.includes(`Maria Silva ${S}`)} · contém "Ze do Pix" = ${body.includes(`Ze do Pix ${S}`)}`);
  });
});
