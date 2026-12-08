import { randomUUID } from "node:crypto";

import { test } from "./helpers/test";
import { randomInt } from "node:crypto";

import {
  openConversation,
  admin,
  capture,
  insertQaRecord,
  creds,
  expect,
  login,
  measureOverflow,
  recordQaEvidence,
  pageOverflow,
  type Creds,
} from "./qa-l12-comum";

const SUFFIX = `${Date.now()}`.slice(-7);

let c: Creds;
let contactId = "";
let conversationId = "";
let pipelineLongId = "";
let pipelineArchivedId = "";

test.describe("Lot 12 — contact panel in Inbox", () => {
  test.describe.configure({ timeout: 420_000 });

  test.beforeAll(async () => {
    test.setTimeout(420_000);
    c = creds();

    for (const [name, tags] of [
      [`Vizinha ${SUFFIX} A`, ["VIP"]],
      [`Vizinha ${SUFFIX} B`, ["vip "]],
      [`Vizinha ${SUFFIX} C`, ["vip", "Obra"]],
      [`Vizinha ${SUFFIX} D`, []],
    ] as [string, string[]][]) {
      await insertQaRecord("contacts", {
        organization_id: c.org_id,
        name: name,
        phone_number: `+5511${randomInt(100000000, 1000000000)}`,
        tags,
      });
    }

    contactId = await insertQaRecord("contacts", {
      organization_id: c.org_id,
      name: `Cliente L12 ${SUFFIX}`,
      phone_number: `+55119${SUFFIX}`,
      tags: ["VIP"],
    });
    const channel = await insertQaRecord("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-l12-${randomUUID()}`,
      display_name: "Canal QA L12",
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
      body: "Oi, quero saber dos horários",
      sent_at: new Date().toISOString(),
    });

    pipelineLongId = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Funil de Vendas Consultivas B2B Enterprise ${SUFFIX}`,
      slug: `qa-l12-longo-${SUFFIX}`,
    });
    pipelineArchivedId = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Funil Arquivado ${SUFFIX}`,
      slug: `qa-l12-arq-${SUFFIX}`,
      is_archived: true,
    });

    const stageLong = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineLongId,
      name: "Proposta enviada ao comitê",
      slug: `proposta-${SUFFIX}`,
      position: 1000,
    });
    const stageGain = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineLongId,
      name: "Closed",
      slug: `fechado-${SUFFIX}`,
      position: 2000,
      is_won: true,
    });
    const stageArq = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineArchivedId,
      name: "Etapa Sumida",
      slug: `sumida-${SUFFIX}`,
      position: 1000,
    });

    await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineLongId,
      stage_id: stageLong,
      contact_id: contactId,
      title: `Proposta ${SUFFIX}`,
      position_in_stage: 1000,
      source: "manual",
    });
    await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineLongId,
      stage_id: stageGain,
      contact_id: contactId,
      title: `Proposta ${SUFFIX}`,
      position_in_stage: 2000,
      source: "manual",
      status: "won",
    });
    await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineArchivedId,
      stage_id: stageArq,
      contact_id: contactId,
      title: `Fantasma ${SUFFIX}`,
      position_in_stage: 1000,
      source: "manual",
    });
  });

  test.afterAll(async () => {
    test.setTimeout(420_000);
    for (const p of [pipelineLongId, pipelineArchivedId]) {
      if (!p) continue;
      await admin.from("crm_lead_activities").delete().eq("pipeline_id", p);
      await admin.from("crm_leads").delete().eq("pipeline_id", p);
      await admin.from("crm_stages").delete().eq("pipeline_id", p);
      await admin.from("crm_pipelines").delete().eq("id", p);
    }
    await admin.from("contacts").delete().like("name", `%${SUFFIX}%`);
  });

  test("#909 + #944 — button and dialog have the same name; leads say Funnel · Stage and Win/Lost", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);

    const responseSummary = page.waitForResponse((r) => r.url().includes("/crm-summary"));
    await openConversation(page, conversationId);
    await expect(page.getByText(`Cliente L12 ${SUFFIX}`).first()).toBeVisible({ timeout: 60_000 });

    const rr = await responseSummary;
    recordQaEvidence(`#944 · GET /crm-summary = ${rr.status()}`);

    const button = page.getByRole("button", { name: "New deal" });
    await expect(button).toBeVisible({ timeout: 30_000 });
    recordQaEvidence(`#909 · rótulo do botão = "${await button.innerText()}"`);
    await capture(page, "909-01-painel-com-botao-novo-lead");
    await button.click();
    const dialogLocal = page.getByRole("dialog");
    await expect(dialogLocal).toBeVisible();
    const titulo = await dialogLocal.getByRole("heading").first().innerText();
    recordQaEvidence(`#909 · título do diálogo = "${titulo}"`);
    expect(titulo.trim()).toBe("New deal");
    await capture(page, "909-02-dialogo-mesmo-nome");
    await page.keyboard.press("Escape");
    await expect(dialogLocal).toHaveCount(0);

    const section = page.locator('[data-testid="inbox-campos-lead"]');
    await expect(section.getByText("Recent deals")).toBeVisible();
    const text = await section.innerText();
    recordQaEvidence(`#944 · seção "Negócios recentes" = ${JSON.stringify(text)}`);

    expect(text, "o lead do funil ARQUIVADO não pode aparecer").not.toContain(`Fantasma ${SUFFIX}`);
    expect(text).toContain(`Funil de Vendas Consultivas B2B Enterprise ${SUFFIX} · Proposta enviada ao comitê`);
    expect(text).toContain(`Funil de Vendas Consultivas B2B Enterprise ${SUFFIX} · Fechado`);
    expect(text, 'o desfecho é "Ganho", nunca o "Pago" do vocabulário de e-commerce').toContain("Won");
    expect(text).not.toContain("Pago");

    const { data: voc } = await admin
      .from("crm_pipelines")
      .select("vocabulary")
      .eq("id", pipelineLongId)
      .single();
    recordQaEvidence(`#944 · crm_pipelines.vocabulary do funil = ${JSON.stringify(voc)}`);
    await capture(page, "944-03-leads-recentes-funil-e-etapa");

    const row = await measureOverflow(page, '[data-testid="inbox-campos-lead"] .line-clamp-2');
    recordQaEvidence(`L12.G2.3 · 1440px "Funil · Etapa": scrollWidth=${row.scrollWidth} clientWidth=${row.clientWidth} transborda=${row.transborda}`);
  });

  test("#946 — the suggestion collapses mixed and duplicate boxes, and does not offer what the contact already has", async ({
    page,
  }) => {
    await login(page, c.users.manager!.email, c.password);
    const responseTags = page.waitForResponse((r) => r.url().includes("/api/v1/contact-tags"));
    await openConversation(page, conversationId);
    await expect(page.getByText(`Cliente L12 ${SUFFIX}`).first()).toBeVisible({ timeout: 60_000 });

    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    const rt = await responseTags;
    const bodyTags = await rt.text();
    recordQaEvidence(`L12.G2.1 · GET /api/v1/contact-tags = ${rt.status()} · corpo = ${bodyTags.slice(0, 400)}`);
    expect(rt.status(), "a org tem contato SEM tag e contato COM tag").toBe(200);

    const field = page.getByLabel("Add tag to contact");
    await expect(field).toBeVisible();

    const chips = await page.getByRole("button", { name: /^\+ / }).allInnerTexts();
    recordQaEvidence(`#946 · chips oferecidos = ${JSON.stringify(chips)}`);
    expect(chips.filter((x) => x.trim().toLowerCase() === "+ vip")).toEqual([]);
    expect(chips.map((x) => x.trim())).toContain("+ obra");
    expect(bodyTags).toContain("vip");
    const clean = chips.map((x) => x.replace(/^\+\s*/, "").trim());
    expect(new Set(clean).size, "nenhuma duplicata na sugestão").toBe(clean.length);
    expect(clean.every((x) => x === x.toLowerCase()), "a sugestão mostra a forma que o clique grava").toBe(true);
    await capture(page, "946-04-sugestao-de-tags");

    const before = (await admin.from("contacts").select("tags").eq("id", contactId).single()).data;
    const response = page.waitForResponse(
      (r) => r.url().includes(`/contacts/${contactId}`) && r.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: "+ obra", exact: true }).click();
    const dialogLocal = page.getByRole("dialog");
    await expect(dialogLocal).toBeVisible();
    await dialogLocal.getByRole("button", { name: "Add tag" }).click();
    const r = await response;
    const { data: after } = await admin.from("contacts").select("tags").eq("id", contactId).single();
    recordQaEvidence(`#946 · PATCH = ${r.status()} · antes=${JSON.stringify(before)} depois=${JSON.stringify(after)}`);
    expect((after as { tags: string[] }).tags).toContain("obra");
    await capture(page, "946-05-tag-gravada-normalizada");
  });

  test("#1206 — the label filter finds the conversation in both boxes", async ({ page }) => {
    const onlyInContact = `l12-contato-${SUFFIX}`;
    const onlyInConversation = `l12-conversa-${SUFFIX}`;
    const reserved = `l12, (reservado) {${SUFFIX}}`;

    const channel = await insertQaRecord("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-l12-tag-${randomUUID()}`,
      display_name: "Canal QA L12 tags",
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
    const conversationWith = async (name: string, tagsOfContact: string[], tagsOfConversation: string[]) => {
      const contact = await insertQaRecord("contacts", {
        organization_id: c.org_id,
        name: `${name} ${SUFFIX}`,
        phone_number: `+5511${randomInt(100000000, 1000000000)}`,
        tags: tagsOfContact,
      });
      return insertQaRecord("conversations", {
        organization_id: c.org_id,
        contact_id: contact,
        channel_session_id: channel,
        status: "open",
        tags: tagsOfConversation,
      });
    };
    const byContact = await conversationWith("Marcada no contato", [onlyInContact, reserved], []);
    const byConversation = await conversationWith("Marcada na conversa", [], [onlyInConversation]);
    const withoutBrand = await conversationWith("Sem marcador", [], []);

    try {
      await login(page, c.users.manager!.email, c.password);
      const idsOfFilter = async (tag: string) => {
        const r = await page.request.get(
          `/api/v1/conversations?limit=100&tag=${encodeURIComponent(tag)}`,
        );
        const body = await r.text();
        recordQaEvidence(`#1206 · GET ?tag=${tag} = ${r.status()} · ${body.slice(0, 200)}`);
        expect(r.status(), `a lista filtrada por "${tag}" responde`).toBe(200);
        return (JSON.parse(body) as { data: { id: string }[] }).data.map((x) => x.id);
      };

      const ofContact = await idsOfFilter(onlyInContact);
      expect(ofContact).toContain(byContact);
      expect(ofContact).not.toContain(byConversation);
      expect(ofContact).not.toContain(withoutBrand);

      const ofConversation = await idsOfFilter(onlyInConversation);
      expect(ofConversation).toContain(byConversation);
      expect(ofConversation).not.toContain(byContact);
      expect(ofConversation).not.toContain(withoutBrand);

      expect(await idsOfFilter(reserved)).toEqual([byContact]);

      const count = await page.request.get(
        `/api/v1/conversations/counts?tag=${encodeURIComponent(onlyInContact)}`,
      );
      const bodyOfCount = await count.text();
      recordQaEvidence(
        `#1259 · GET counts?tag=${onlyInContact} = ${count.status()} · ${bodyOfCount.slice(0, 200)}`,
      );
      expect(count.status(), "a contagem das abas responde com marcador filtrado").toBe(200);
      const { data: numbers } = JSON.parse(bodyOfCount) as { data: { all: number } };
      expect(numbers.all, "a aba Todas conta a conversa que o filtro acha").toBeGreaterThanOrEqual(1);
    } finally {
      await admin.from("conversations").delete().in("id", [byContact, byConversation, withoutBrand]);
      await admin.from("channel_sessions").delete().eq("id", channel);
    }
  });
});

test.describe("Lot 12 — the panel at 400 px and in the dark theme", () => {
  test.describe.configure({ timeout: 420_000 });
  test.use({ viewport: { width: 400, height: 860 }, colorScheme: "dark" });

  test("L12.G2.2/G2.3 — Button Row and Funnel Line Step Fit", async ({ page }) => {
    const cc = creds();
    await login(page, cc.users.manager!.email, cc.password);
    const { data: conv } = await admin
      .from("conversations")
      .select("id, contacts!inner(name)")
      .eq("organization_id", cc.org_id)
      .like("contacts.name", "Cliente L12 %")
      .limit(1)
      .single();
    const id = (conv as { id: string } | null)?.id;
    expect(id, "a conversa da fixture tem de existir").toBeTruthy();
    await openConversation(page, id!);

    const buttonPanel = page.getByRole("button", { name: /Contato|CRM|Painel/i }).first();
    if (await buttonPanel.count()) await buttonPanel.click().catch(() => {});

    const pageLocal = await pageOverflow(page);
    recordQaEvidence(`L12.G2.2 · 400px tema escuro · documento: scrollWidth=${pageLocal.scrollWidth} clientWidth=${pageLocal.clientWidth} transborda=${pageLocal.transborda}`);
    await capture(page, "g2-06-inbox-400px-escuro");
    expect(pageLocal.transborda, "nada pode rolar na horizontal em 400 px").toBe(false);
  });
});


test("quick response uses nameless reservation and preserves the name filled in the actual submission", async ({ page }) => {
  test.setTimeout(150_000);
  const { createServer } = await import("node:http");
  const { mkdirSync } = await import("node:fs");
  const { loadEnvLocal: loadEnvLocal } = await import("../../scripts/lib/env-de-teste");
  const { loginAsAdmin: loginHowAdmin, readCredentials: readCreds } = await import("./helpers/login-admin");
  const cc = creds();
  const environment = loadEnvLocal();
  const transport = new URL(environment.WAHA_API_BASE_URL!);
  expect(["127.0.0.1", "localhost"]).toContain(transport.hostname);
  expect(Number(transport.port)).toBeGreaterThan(0);
  const received: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      if (req.url?.endsWith("/sendText")) {
        const date = JSON.parse(body) as { text?: unknown };
        if (typeof date.text === "string") received.push(date.text);
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: `reserva-${randomUUID()}`, status: "WORKING" }));
    });
  });
  let channel = "";
  let contact = "";
  let conversation = "";
  const suffix = randomUUID().slice(0, 8);
  const titulo = `Reserva ${suffix}`;
  const shortcut = `reserva${suffix}`;
  try {
    await new Promise<void>((resolves, reject) => {
      server.once("error", reject);
      server.listen(Number(transport.port), transport.hostname, resolves);
    });
    channel = await insertQaRecord("channel_sessions", { organization_id: cc.org_id, display_name: titulo, waha_session_name: `reserva-${suffix}`, status: "WORKING", webhook_secret_encrypted: "\\x00" });
    const knobs = await admin.from("channel_knobs").insert({ organization_id: cc.org_id, channel_session_id: channel, window_start_hour: 0, window_end_hour: 24, timezone: "UTC", allow_sunday: true, throttle_ms: 0, jitter_max_ms: 0 });
    expect(knobs.error).toBeNull();
    contact = await insertQaRecord("contacts", { organization_id: cc.org_id, name: null, display_name: null, phone_number: `+5511${randomInt(100000000, 1000000000)}` });
    conversation = await insertQaRecord("conversations", { organization_id: cc.org_id, channel_session_id: channel, contact_id: contact, status: "open", assignee_kind: "user", assigned_to_user_id: cc.users.admin!.id });
    await insertQaRecord("messages", { organization_id: cc.org_id, conversation_id: conversation, channel_session_id: channel, contact_id: contact, direction: "inbound", type: "text", body: "Olá", status: "delivered", sent_via: "external_device", sent_at: new Date().toISOString() });
    await loginHowAdmin(page, readCreds());
    await page.goto("/app/templates");
    await page.getByRole("button", { name: "New quick reply", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')).toBeVisible();
    await dialog.getByLabel("Title", { exact: true }).fill(titulo);
    await dialog.getByLabel("Message", { exact: true }).fill('Oi {{primeiro_nome|"aluno"}}!');
    await dialog.getByLabel("Shortcut (optional)").fill(shortcut);
    const [created] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === "/api/v1/message-templates" && r.request().method() === "POST"),
      dialog.getByRole("button", { name: "Create quick reply", exact: true }).click(),
    ]);
    expect(created.ok()).toBe(true);
    const receipt = (await created.json()) as { data: { id: string; organization_id: string } };
    expect(receipt.data.organization_id).toBe(cc.org_id);
    const templateId = receipt.data.id;
    const choose = async (expected: string) => {
      await page.goto(`/app/inbox?id=${conversation}`);
      const field = page.getByRole("textbox", { name: "Message", exact: true });
      await field.fill(`/${shortcut}`);
      await page.getByRole("listbox", { name: "Script templates" }).getByRole("button", { name: new RegExp(titulo) }).click();
      await expect(field).toHaveValue(expected);
    };
    for (const [name, expected] of [[null, "Oi aluno!"], ["Ana Souza", "Oi Ana!"]] as const) {
      const person = await admin.from("contacts").update({ name: name }).eq("organization_id", cc.org_id).eq("id", contact);
      expect(person.error).toBeNull();
      await choose(expected);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await expect.poll(() => received.includes(expected)).toBe(true);
      await expect(page.getByText(expected, { exact: true })).toBeVisible();
    }
    const invalidates = 'Oi {{primeiro_nome|aluno}}!';
    const edited = await page.request.patch(`/api/v1/message-templates/${templateId}`, { data: { body: invalidates } });
    expect(edited.ok()).toBe(true);
    await choose(invalidates);
    expect(received).toEqual(["Oi aluno!", "Oi Ana!"]);
    mkdirSync("evidence/antigos-core-3405", { recursive: true });
    await page.screenshot({ path: "evidence/antigos-core-3405/resposta-rapida-e-envios.png" });
  } finally {
    const errors: boolean[] = [];
    try {
      for (const [table, column, value] of [
        ["message_templates", "title", titulo], ["messages", "conversation_id", conversation],
        ["conversations", "id", conversation], ["contacts", "id", contact],
        ["channel_knobs", "channel_session_id", channel], ["channel_sessions", "id", channel],
      ]) {
        if (!value) continue;
        try {
          const { error } = await admin.from(table!).delete().eq("organization_id", cc.org_id).eq(column!, value!);
          errors.push(error !== null);
        } catch { errors.push(true); }
      }
    } finally {
      if (server.listening) await new Promise<void>((resolves, reject) => server.close((error) => error ? reject(error) : resolves()));
    }
    expect(errors.every((errorLocal) => !errorLocal), "limpeza da fixture da resposta rápida").toBe(true);
  }
});
