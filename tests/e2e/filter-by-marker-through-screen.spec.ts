import { randomInt, randomUUID } from "node:crypto";

import { test, type Page } from "./helpers/test";

import {
  openConversation,
  openBoard,
  admin,
  capture,
  creds,
  expect,
  insertQaRecord,
  login,
  recordQaEvidence,
  type Creds,
} from "./qa-l12-common";

const SUFFIX = `${Date.now()}`.slice(-7);

let c: Creds;
let channel = "";
const conversations: string[] = [];
const contacts: string[] = [];
let pipeline = "";

async function conversationOf(name: string): Promise<{ contato: string; conversa: string }> {
  const contact = await insertQaRecord("contacts", {
    organization_id: c.org_id,
    name: name,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
    tags: [],
  });
  const conversation = await insertQaRecord("conversations", {
    organization_id: c.org_id,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    tags: [],
  });
  await insertQaRecord("messages", {
    organization_id: c.org_id,
    contact_id: contact,
    conversation_id: conversation,
    channel_session_id: channel,
    direction: "inbound",
    type: "text",
    status: "received",
    body: `Olá, aqui é ${name}`,
    sent_at: new Date().toISOString(),
  });
  contacts.push(contact);
  conversations.push(conversation);
  return { contato: contact, conversa: conversation };
}

const itemOfList = (page: Page, conversationId: string) =>
  page.locator(`button[data-conversation-id="${conversationId}"]`);

async function mark(page: Page, field: string, route: string, tag: string): Promise<void> {
  const response = page.waitForResponse(
    (r) => r.url().includes(route) && r.request().method() === "PATCH",
  );
  const entrada = page.getByLabel(field);
  await entrada.fill(tag);
  await entrada.press("Enter");
  const r = await response;
  recordQaEvidence(`filtro-pela-tela · PATCH ${route} (${tag}) = ${r.status()}`);
  expect(r.status(), `gravar "${tag}" pelo campo "${field}"`).toBe(200);
}

async function irByList(page: Page, name: string, conversationId: string): Promise<void> {
  const search = page.getByLabel("Search conversations");
  await search.fill(name);
  await itemOfList(page, conversationId).click();
  await expect(itemOfList(page, conversationId)).toHaveAttribute("aria-current", "true");
  await search.fill("");
}

test.describe("filter by marker, by screen", () => {
  test.describe.configure({ timeout: 300_000 });

  test.beforeAll(async () => {
    test.setTimeout(300_000);
    c = creds();
    channel = await insertQaRecord("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-filtro-tela-${randomUUID()}`,
      display_name: "Canal QA filtro por marcador",
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
  });

  test.afterAll(async () => {
    if (conversations.length) await admin.from("conversations").delete().in("id", conversations);
    if (pipeline) await admin.from("crm_pipelines").delete().eq("id", pipeline);
    if (contacts.length) await admin.from("contacts").delete().in("id", contacts);
    if (channel) await admin.from("channel_sessions").delete().eq("id", channel);
  });

  test("Inbox (#1206): the selector offers both boxes and each marker finds its conversation", async ({
    page,
  }) => {
    const nameConversation = `Filtro Conversa ${SUFFIX}`;
    const nameContact = `Filtro Contato ${SUFFIX}`;
    const nameNeutral = `Filtro Neutro ${SUFFIX}`;
    const tagOfConversation = `retorno-${SUFFIX}`;
    const tagOfContact = `vip-${SUFFIX}`;

    const a = await conversationOf(nameConversation);
    const b = await conversationOf(nameContact);
    const n = await conversationOf(nameNeutral);

    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error :: ${m.text().slice(0, 200)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(`HTTP ${r.status()} :: ${r.url().slice(0, 140)}`);
    });
    page.on("requestfailed", (r) => {
      errors.push(`requestfailed :: ${r.url().slice(0, 140)} :: ${r.failure()?.errorText ?? "?"}`);
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __filtro?: string[] };
      w.__filtro = [];
      const account = () => document.querySelectorAll('[role="menuitemcheckbox"]').length;
      const brand = (verbo: string, target: string) =>
        w.__filtro!.length < 400 &&
        w.__filtro!.push(
          `${performance.now().toFixed(0)}ms ${verbo} ${target} | menu=${
            document.querySelectorAll('[role="menu"]').length
          } options=${account()} altura=${document.body.scrollHeight} viewport=${window.innerHeight}`,
        );
      const interessa = (nLocal: Node): string | null => {
        if (!(nLocal instanceof Element)) return null;
        const role = nLocal.getAttribute("role");
        if (role === "menuitemcheckbox" || role === "menu") return `${role}:${nLocal.textContent?.trim().slice(0, 40) ?? ""}`;
        const inside = nLocal.querySelector('[role="menu"], [role="menuitemcheckbox"]');
        return inside ? `ancestral-de:${inside.getAttribute("role")}` : null;
      };
      new MutationObserver((list) => {
        for (const m of list) {
          for (const nLocal of m.removedNodes) {
            const q = interessa(nLocal);
            if (q) brand("SAIU", q);
          }
          for (const nLocal of m.addedNodes) {
            const q = interessa(nLocal);
            if (q) brand("entrou", q);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener("resize", () => brand("resize", `${window.innerWidth}x${window.innerHeight}`));
      document.addEventListener("focusin", (e) =>
        brand("focusin", (e.target as Element)?.tagName ?? "?"), true);
    });

    await login(page, c.users.manager!.email, c.password);
    await openConversation(page, a.conversa);
    await page.getByRole("tab", { name: /^Todas/ }).click();

    await mark(page, "Add tag to conversation", `/conversations/${a.conversa}`, tagOfConversation);

    await irByList(page, nameContact, b.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await mark(page, "Add tag to contact", "/contacts/", tagOfContact);

    const selector = page.getByRole("button", { name: "Filter by tag" });
    await selector.click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagOfConversation, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true })).toBeVisible();

    const looks = async (milestone: string) => {
      const s = await page.evaluate(() => ({
        menu: document.querySelectorAll('[role="menu"]').length,
        opcoes: [...document.querySelectorAll('[role="menuitemcheckbox"]')].map((o) => o.textContent?.trim() ?? ""),
        altura: document.body.scrollHeight,
        viewport: window.innerHeight,
      }));
      recordQaEvidence(
        `filtro-instrumento · ${milestone} · menu=${s.menu} opcoes=[${s.opcoes.join("|")}] altura=${s.altura} viewport=${s.viewport}`,
      );
    };
    await looks("antes-do-screenshot");
    await capture(page, "filtro-tela-01-inbox-uniao-dos-vocabularios");
    await looks("depois-do-screenshot");

    try {
      await page
        .getByRole("menuitemcheckbox", { name: tagOfContact, exact: true })
        .click({ timeout: 15_000 });
      recordQaEvidence("filtro-instrumento · clique OK");
    } catch (e) {
      recordQaEvidence(`filtro-instrumento · clique FALHOU :: ${(e as Error).message.split("\n")[0]}`);
    }
    const filme = await page.evaluate(
      () => (window as unknown as { __filtro?: string[] }).__filtro ?? [],
    );
    recordQaEvidence(`filtro-instrumento · FILME (${filme.length} mutações, últimas 80):`);
    for (const row of filme.slice(-80)) recordQaEvidence(`filtro-instrumento ·   ${row}`);
    recordQaEvidence(`filtro-instrumento · ERROS (${errors.length}):`);
    for (const row of errors) recordQaEvidence(`filtro-instrumento ·   ${row}`);
    await looks("depois-do-clique");
    await page.keyboard.press("Escape");
    await expect(itemOfList(page, b.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemOfList(page, a.conversa)).toHaveCount(0);
    await expect(itemOfList(page, n.conversa)).toHaveCount(0);
    await capture(page, "filtro-tela-02-inbox-pelo-contato");

    await selector.click();
    await page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagOfConversation, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(itemOfList(page, a.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemOfList(page, b.conversa)).toHaveCount(0);
    await expect(itemOfList(page, n.conversa)).toHaveCount(0);
    await capture(page, "filtro-tela-03-inbox-pela-conversa");
  });

  test("ABLATION (experiment): the same case WITHOUT capture() before the click", async ({
    page,
  }) => {
    const nameConversation = `Filtro Conversa ${SUFFIX}b`;
    const nameContact = `Filtro Contato ${SUFFIX}b`;
    const nameNeutral = `Filtro Neutro ${SUFFIX}b`;
    const tagOfConversation = `retorno-${SUFFIX}b`;
    const tagOfContact = `vip-${SUFFIX}b`;

    const a = await conversationOf(nameConversation);
    const b = await conversationOf(nameContact);
    const n = await conversationOf(nameNeutral);

    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(`console.error :: ${m.text().slice(0, 200)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(`HTTP ${r.status()} :: ${r.url().slice(0, 140)}`);
    });
    page.on("requestfailed", (r) => {
      errors.push(`requestfailed :: ${r.url().slice(0, 140)} :: ${r.failure()?.errorText ?? "?"}`);
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __filtro?: string[] };
      w.__filtro = [];
      const account = () => document.querySelectorAll('[role="menuitemcheckbox"]').length;
      const brand = (verbo: string, target: string) =>
        w.__filtro!.length < 400 &&
        w.__filtro!.push(
          `${performance.now().toFixed(0)}ms ${verbo} ${target} | menu=${
            document.querySelectorAll('[role="menu"]').length
          } options=${account()} altura=${document.body.scrollHeight} viewport=${window.innerHeight}`,
        );
      const interessa = (nLocal: Node): string | null => {
        if (!(nLocal instanceof Element)) return null;
        const role = nLocal.getAttribute("role");
        if (role === "menuitemcheckbox" || role === "menu") return `${role}:${nLocal.textContent?.trim().slice(0, 40) ?? ""}`;
        const inside = nLocal.querySelector('[role="menu"], [role="menuitemcheckbox"]');
        return inside ? `ancestral-de:${inside.getAttribute("role")}` : null;
      };
      new MutationObserver((list) => {
        for (const m of list) {
          for (const nLocal of m.removedNodes) {
            const q = interessa(nLocal);
            if (q) brand("SAIU", q);
          }
          for (const nLocal of m.addedNodes) {
            const q = interessa(nLocal);
            if (q) brand("entrou", q);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener("resize", () => brand("resize", `${window.innerWidth}x${window.innerHeight}`));
      document.addEventListener("focusin", (e) =>
        brand("focusin", (e.target as Element)?.tagName ?? "?"), true);
    });

    await login(page, c.users.manager!.email, c.password);
    await openConversation(page, a.conversa);
    await page.getByRole("tab", { name: /^Todas/ }).click();

    await mark(page, "Add tag to conversation", `/conversations/${a.conversa}`, tagOfConversation);

    await irByList(page, nameContact, b.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await mark(page, "Add tag to contact", "/contacts/", tagOfContact);

    const selector = page.getByRole("button", { name: "Filter by tag" });
    await selector.click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagOfConversation, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true })).toBeVisible();

    const looks = async (milestone: string) => {
      const s = await page.evaluate(() => ({
        menu: document.querySelectorAll('[role="menu"]').length,
        opcoes: [...document.querySelectorAll('[role="menuitemcheckbox"]')].map((o) => o.textContent?.trim() ?? ""),
        altura: document.body.scrollHeight,
        viewport: window.innerHeight,
      }));
      recordQaEvidence(
        `ablacao-instrumento · ${milestone} · menu=${s.menu} opcoes=[${s.opcoes.join("|")}] altura=${s.altura} viewport=${s.viewport}`,
      );
    };
    await looks("sem-screenshot-no-ponto-critico");

    let failureOfClick: Error | null = null;
    try {
      await page
        .getByRole("menuitemcheckbox", { name: tagOfContact, exact: true })
        .click({ timeout: 15_000 });
      recordQaEvidence("ablacao-instrumento · clique OK");
    } catch (e) {
      failureOfClick = e as Error;
      recordQaEvidence(`ablacao-instrumento · clique FALHOU :: ${failureOfClick.message.split("\n")[0]}`);
    }
    const filme = await page.evaluate(
      () => (window as unknown as { __filtro?: string[] }).__filtro ?? [],
    );
    recordQaEvidence(`ablacao-instrumento · FILME (${filme.length} mutações, últimas 80):`);
    for (const row of filme.slice(-80)) recordQaEvidence(`ablacao-instrumento ·   ${row}`);
    recordQaEvidence(`ablacao-instrumento · ERROS (${errors.length}):`);
    for (const row of errors) recordQaEvidence(`ablacao-instrumento ·   ${row}`);
    await looks("depois-do-clique");
    await capture(page, "ablacao-filtro-tela-01-uniao-dos-vocabularios-tardia");
    if (failureOfClick) throw failureOfClick;
    await page.keyboard.press("Escape");
    await expect(itemOfList(page, b.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemOfList(page, a.conversa)).toHaveCount(0);
    await expect(itemOfList(page, n.conversa)).toHaveCount(0);
    await capture(page, "ablacao-filtro-tela-02-inbox-pelo-contato");

    await selector.click();
    await page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagOfConversation, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(itemOfList(page, a.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemOfList(page, b.conversa)).toHaveCount(0);
    await expect(itemOfList(page, n.conversa)).toHaveCount(0);
    await capture(page, "ablacao-filtro-tela-03-inbox-pela-conversa");
  });

  test("Funnel (#1208): the contact marker AND the conversation marker filter the board", async ({
    page,
  }) => {
    const name = `Filtro Funil ${SUFFIX}`;
    const cardMarcado = `Card Marcado ${SUFFIX}`;
    const cardNeutral = `Card Neutro ${SUFFIX}`;
    const tagOfContact = `obra-${SUFFIX}`;
    const onlyInConversation = `so-conversa-${SUFFIX}`;

    const target = await conversationOf(name);
    const neutral = await conversationOf(`Filtro Funil Neutro ${SUFFIX}`);

    pipeline = await insertQaRecord("crm_pipelines", {
      organization_id: c.org_id,
      name: `Funil filtro por marcador ${SUFFIX}`,
      slug: `qa-filtro-tela-${SUFFIX}`,
    });
    const stage = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipeline,
      name: "Contato feito",
      slug: `contato-${SUFFIX}`,
      position: 1000,
    });
    for (const [titulo, contact, position] of [
      [cardMarcado, target.contato, 1000],
      [cardNeutral, neutral.contato, 2000],
    ] as [string, string, number][]) {
      await insertQaRecord("crm_leads", {
        organization_id: c.org_id,
        pipeline_id: pipeline,
        stage_id: stage,
        contact_id: contact,
        title: titulo,
        position_in_stage: position,
        source: "manual",
      });
    }

    await login(page, c.users.manager!.email, c.password);
    await openConversation(page, target.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await mark(page, "Add tag to contact", "/contacts/", tagOfContact);
    await mark(page, "Add tag to conversation", `/conversations/${target.conversa}`, onlyInConversation);

    await openBoard(page, pipeline, cardMarcado);
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutral}` })).toBeVisible();

    await page.getByRole("button", { name: "Tag: all" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("menuitemcheckbox", { name: onlyInConversation, exact: true })).toBeVisible();
    await capture(page, "filtro-tela-04-quadro-oferece-o-do-contato-e-o-da-conversa");

    await page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutral}` })).toHaveCount(0);
    await capture(page, "filtro-tela-05-quadro-filtrado-pelo-contato");

    const rscOfPipeline = (url: URL) =>
      url.pathname === `/app/pipelines/${pipeline}` && url.searchParams.has("_rsc");
    await page.route(rscOfPipeline, async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue().catch((error: unknown) => {
        if (!String(error).includes("Route is already handled")) throw error;
      });
    });
    await page.getByRole("button", { name: `Tag: ${tagOfContact}`, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagOfContact, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: onlyInConversation, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutral}` })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`\\?tag=${onlyInConversation}$`), { timeout: 30_000 });
    await page.unroute(rscOfPipeline);
    await expect(page.getByRole("button", { name: `Tag: ${onlyInConversation}`, exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible();
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutral}` })).toHaveCount(0);
    await capture(page, "filtro-tela-06-quadro-filtrado-pela-conversa");
  });
});
