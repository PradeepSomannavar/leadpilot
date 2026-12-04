import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";

import { test, expect, type Locator, type Page } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { ajusteDeRolagem, caixaInteiraNoRecorte } from "./helpers/recorte-do-alvo";

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const EVIDENCE = path.join(process.cwd(), "evidence", "ia-no-celular-20261023");
const FLOOR_OF_TAP = 44;
const BORDER_RIGHT = 390 - 16;

const password = `Local-${randomUUID()}!`;
const NAME_OF_AGENT = `Agente celular ${randomUUID().slice(0, 8)}`;
const NAME_OF_CONTACT = "Cliente da fila no celular";

const semente = { usuario: "", email: "", org: "", agente: "", ponteiro: "", caso: "" };
const semeadas: Record<string, number> = {};

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });
test.describe.configure({ timeout: 240_000 });

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  semeadas[table] = (semeadas[table] ?? 0) + 1;
  return (date as { id: string }).id;
}

async function measure(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  });
}

async function scrollOfMain(page: Page): Promise<number> {
  return page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth);
}

function measureCropOfTarget(link: Locator, offset = 0) {
  return link.evaluate((el, d) => {
    let pane: HTMLElement | null = el.parentElement;
    while (pane !== null) {
      const o = getComputedStyle(pane).overflowY;
      if (o === "auto" || o === "scroll") break;
      pane = pane.parentElement;
    }
    window.scrollTo(0, 0);
    if (pane !== null && d !== 0) pane.scrollTop += d;

    const style = getComputedStyle(el, "::before");
    const height = parseFloat(style.height);
    const r = el.getBoundingClientRect();
    const slack = (height - r.height) / 2;
    const box = { top: r.top - slack, bottom: r.bottom + slack };
    const pr = pane?.getBoundingClientRect() ?? null;
    const porto = pr === null ? { top: 0, bottom: window.innerHeight } : { top: pr.top, bottom: pr.bottom };

    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const falls = (dy: number) => {
      const target = document.elementFromPoint(x, y + dy);
      return target !== null && (target === el || el.contains(target));
    };
    const MARGEM = 4;
    return {
      altura: height,
      position: style.position,
      caixa: box,
      porto,
      rolagem: pane?.scrollTop ?? 0,
      rolavel: pane !== null,
      toque: height / 2 - MARGEM,
      controle: height / 2 + MARGEM,
      acima: falls(-(height / 2 - MARGEM)),
      abaixo: falls(height / 2 - MARGEM),
      acimaFora: falls(-(height / 2 + MARGEM)),
      abaixoFora: falls(height / 2 + MARGEM),
    };
  }, offset);
}

async function proofCard(table: Locator, label: string) {
  expect(await table.locator("thead").evaluate((el) => getComputedStyle(el).display), `${label}: cabeçalho`).toBe(
    "none",
  );
  const scroll = await table.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth);
  expect(scroll, `${scroll}px: a caixa da tabela de ${label} rola para o lado`).toBeLessThanOrEqual(1);
}

async function seed() {
  const email = `ia-no-celular-${randomUUID()}@invariant.test`;
  const created = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (created.error || !created.data.user) throw created.error ?? new Error("sem usuário");
  semente.usuario = created.data.user.id;
  semente.email = email;

  const org = await insert("organizations", {
    slug: `ia-no-celular-${randomUUID()}`,
    legal_name: "IA no celular",
    display_name: "IA no celular",
    onboarded_at: new Date().toISOString(),
  });
  semente.org = org;
  await insert("user_organizations", {
    organization_id: org,
    user_id: semente.usuario,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });

  const session = await insert("channel_sessions", {
    organization_id: org,
    waha_session_name: `e2e-ia-no-celular-${randomUUID()}`,
    webhook_secret_encrypted: "e2e",
  });
  const agent = await insert("ai_agents", {
    organization_id: org,
    name: NAME_OF_AGENT,
    kind: "mcp_agent",
    system_prompt: "Atenda com objetividade.",
    model: "claude-sonnet-4-6",
  });
  semente.agente = agent;
  const version = await insert("ai_agent_versions", {
    organization_id: org,
    agent_id: agent,
    version_number: 1,
    system_prompt: "Atenda com objetividade.",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    channel_session_id: session,
    status: "published",
    published_at: new Date().toISOString(),
  });
  const pointer = await db.from("ai_agents").update({ published_version_id: version }).eq("id", agent);
  if (pointer.error) throw new Error(`published_version_id: ${pointer.error.message}`);

  for (const [i, cost] of [1234, 87].entries()) {
    await insert("llm_calls", {
      organization_id: org,
      agent_id: agent,
      purpose: "agent_turn",
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      status: "ok",
      input_tokens: 1200,
      output_tokens: 340,
      cost_cents: cost,
      latency_ms: 2380,
      created_at: new Date(Date.now() - (i + 1) * 60_000).toISOString(),
    });
  }

  await insert("agent_inbox_items", {
    organization_id: org,
    kind: "promotion_review",
    severity: "info",
    title: "Há propostas novas para o assistente",
  });

  await insert("ai_knowledge_sources", {
    organization_id: org,
    agent_id: agent,
    source_type: "faq",
    name: "Perguntas frequentes",
    status: "ready",
  });

  const contact = await insert("contacts", { organization_id: org, display_name: NAME_OF_CONTACT });

  const conversation = await insert("conversations", {
    organization_id: org,
    contact_id: contact,
    channel_session_id: session,
    status: "ai_handling",
    assignee_kind: "ai",
    last_inbound_at: new Date().toISOString(),
  });
  semente.caso = await insert("agent_cases", {
    organization_id: org,
    conversation_id: conversation,
    status: "awaiting_human",
    title: "Caso do celular",
    summary: "Cliente quer trocar o tamanho do pedido.",
    blocker: "precisa de alguém com alçada",
    source: "agent",
  });

  const fromHereThreeDays = new Date(Date.now() + 3 * 86_400_000).toISOString();
  await insert("cron_jobs", {
    organization_id: org,
    contact_id: contact,
    kind: "at",
    job_kind: "followup_turn",
    next_run_at: fromHereThreeDays,
    enabled: true,
    payload: {
      reason: "Cliente pediu para retornar depois do feriado com uma explicação bem comprida",
      promise: "Vamos avisar assim que o produto voltar ao estoque",
      promised_at: fromHereThreeDays,
      context_snapshot: null,
    },
  });

  const post = (y: number) => ({ x: 0, y });
  semente.ponteiro = await insert("followup_flow_pointers", {
    organization_id: org,
    name: "Fluxo do celular",
    draft_graph: {
      nodes: [
        { id: "t1", type: "trigger", label: "Start", position: post(0), config: {} },
        { id: "w1", type: "wait", label: "Wait", position: post(120), config: { mode: "fixed", duration_ms: 300_000 } },
        { id: "end1", type: "end", label: "End", position: post(240), config: { outcome: "exhausted" } },
      ],
      edges: [
        { id: "edge1", source: "t1", target: "w1", priority: 0, condition: { type: "always" } },
        { id: "edge2", source: "w1", target: "end1", priority: 0, condition: { type: "always" } },
      ],
    },
  });
}

test.beforeAll(seed);

test.afterAll(async () => {
  const failures: string[] = [];
  const steps: Array<[tabela: string, coluna: string, valor: string]> = [
    ["agent_cases", "organization_id", semente.org],
    ["conversations", "organization_id", semente.org],
    ["llm_calls", "organization_id", semente.org],
    ["ai_agents", "organization_id", semente.org],
    ["organizations", "id", semente.org],
  ];
  for (const [table, column, value] of steps) {
    const expected = semeadas[table] ?? 0;
    if (!value || expected === 0) continue;
    const { data: date, error } = await db.from(table).delete().eq(column, value).select("id");
    if (error) failures.push(`${table}: ${error.message}`);
    else if ((date?.length ?? 0) < expected) failures.push(`${table}: saíram ${date?.length ?? 0} de ${expected}`);
  }
  if (semente.usuario) {
    const u = await db.auth.admin.deleteUser(semente.usuario);
    if (u.error) failures.push(`usuário: ${u.error.message}`);
  }
  if (failures.length > 0) throw new Error(`a limpeza deixou sobra no banco — ${failures.join("; ")}`);
});

test("[P1] the manager pauses the agent, opens the notice and follows the AI via cell phone", async ({ page }) => {
  mkdirSync(EVIDENCE, { recursive: true });
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(semente.email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

  await test.step("1. agents: the ⋯ is 44px", async () => {
    await page.goto("/app/ai/agents");
    const card = page.locator("li").filter({ hasText: NAME_OF_AGENT });
    const menu = card.getByRole("button", { name: "Actions menu" });
    await expect(menu).toBeVisible({ timeout: 30_000 });
    const r = await measure(menu);
    expect(r.height, "altura do ⋯").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect(r.width, "largura do ⋯").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect(r.right).toBeLessThanOrEqual(BORDER_RIGHT);
    expect(await scrollOfMain(page), "a lista de agentes rola para o lado").toBeLessThanOrEqual(1);
  });

  await test.step("2. Agent screen: selector fits and “Auto Pause” pauses", async () => {
    await page.goto(`/app/ai/agents/${semente.agente}`);
    const operation = page.getByRole("region", { name: "Agent operation" });
    await expect(operation).toBeVisible({ timeout: 30_000 });
    expect(
      await operation.evaluate((el) => el.scrollWidth - el.clientWidth),
      "o seletor de operação empurra a caixa para o lado",
    ).toBeLessThanOrEqual(1);
    const selector = operation.getByRole("combobox", { name: "Operation mode" });
    const s = await measure(selector);
    expect(s.height, "altura do seletor").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect(s.right, "o seletor passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);

    const pause = operation.getByRole("button", { name: "Pause automatic" });
    const p = await measure(pause);
    expect(p.right, "«Pausar automático» passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);
    await page.screenshot({ path: path.join(EVIDENCE, "01-operacao-do-agente.png") });
    await pause.tap();
    await expect(operation.getByRole("button", { name: "Resume automatic" })).toBeVisible({ timeout: 30_000 });
  });

  await test.step("3. card executions", async () => {
    await page.getByRole("tab", { name: "Runs" }).tap();
    const panel = page.getByRole("tabpanel", { name: "Runs" });
    const rows = panel.locator("tbody tr");
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await proofCard(panel.locator("table"), "execuções");
    for (const row of await rows.all()) {
      const details = await measure(row.getByRole("button", { name: "Details" }));
      expect(details.right, "«Detalhes» passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);
    }
    const labels = await rows
      .first()
      .locator("td[data-rotulo]")
      .evaluateAll((tds) =>
        tds.map((td) => ({ rotulo: td.getAttribute("data-rotulo"), content: getComputedStyle(td, "::before").content })),
      );
    expect(labels.map((r) => r.rotulo)).toEqual(["Cost", "Latency"]);
    for (const r of labels) expect(["none", "normal", ""], `${r.rotulo} sem rótulo desenhado`).not.toContain(r.content);
    expect(await scrollOfMain(page), "a aba de execuções rola para o lado").toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(EVIDENCE, "02-execucoes-em-cartao.png") });
  });

  await test.step("4. Notice Center: Target is 44px", async () => {
    await page.goto("/app/ai/inbox");
    const destination = page.getByRole("link", { name: "Open assistant evolution" });
    await expect(destination).toBeVisible({ timeout: 30_000 });
    const r = await measure(destination);
    expect(r.height, "altura do link do destino").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect(r.right).toBeLessThanOrEqual(BORDER_RIGHT);
    expect(await scrollOfMain(page), "a Central rola para o lado").toBeLessThanOrEqual(1);
  });

  await test.step("5. What the agent knows: both buttons fit", async () => {
    await page.goto("/app/ai/knowledge/sources");
    const add = page.getByTestId("acervo-adicionar");
    await expect(page.getByTestId("acervo-reindexar-tudo")).toBeVisible({ timeout: 30_000 });
    for (const button of [page.getByTestId("acervo-reindexar-tudo"), add]) {
      const r = await measure(button);
      expect(r.left).toBeGreaterThanOrEqual(15);
      expect(r.right, "botão do acervo passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);
    }
    expect(await scrollOfMain(page), "o acervo rola para o lado").toBeLessThanOrEqual(1);
  });

  await test.step("6. card follow-up queue", async () => {
    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).tap();
    const row = page.getByTestId("queue-row").filter({ hasText: NAME_OF_CONTACT });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await proofCard(page.getByRole("tabpanel", { name: "Queue" }).locator("table"), "fila");
    const r = await measure(row);
    expect(r.right, "o cartão da fila passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);
    const cancel = await measure(row.getByTestId("cancelar-item-da-fila"));
    expect(cancel.right, "«Cancelar» passa da borda").toBeLessThanOrEqual(BORDER_RIGHT);
    await page.screenshot({ path: path.join(EVIDENCE, "03-fila-em-cartao.png") });
  });

  await test.step("7. builder: the panel is above the bar and the zoom is 44px", async () => {
    await page.goto(`/app/ai/followups/${semente.ponteiro}`);
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: 60_000 });

    for (const classValue of ["zoomin", "zoomout", "fitview"]) {
      const button = page.locator(`.react-flow__controls-${classValue}`);
      await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const r = await button.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect);
      expect(r.width, classValue).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      expect(r.height, classValue).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      const free = await button.evaluate((el) => {
        const c = el.getBoundingClientRect();
        const target = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
        return target !== null && (target === el || el.contains(target));
      });
      expect(free, `o centro de ${classValue} cai em outro elemento`).toBe(true);
    }

    await page.getByTestId("node-card-w1").tap();
    const panel = page.getByTestId("node-config-sheet");
    await expect(panel).toBeVisible({ timeout: 30_000 });
    const bar = page.locator("nav[data-barra-inferior]");
    await expect(bar).toBeVisible();
    const backgroundOfPanel = await panel.evaluate((el) => el.getBoundingClientRect().bottom);
    const topOfBar = await bar.evaluate((el) => el.getBoundingClientRect().top);
    expect(backgroundOfPanel, "o painel do passo desce por trás da barra de abas").toBeLessThanOrEqual(topOfBar + 1);
    await page.screenshot({ path: path.join(EVIDENCE, "04-painel-acima-da-barra.png") });
  });

  await test.step("8. case: «View conversation» has 44px target, and the finger falls on it", async () => {
    await page.goto(`/app/ai/cases?caso=${semente.caso}`);
    const link = page.getByRole("link", { name: "View conversation" });
    await expect(link).toBeVisible({ timeout: 30_000 });
    const RESPIRO_IN_CROP = 8;
    let m = await measureCropOfTarget(link);
    for (let past = 0; past < 3 && m.rolavel; past += 1) {
      const adjustment = ajusteDeRolagem(m.caixa, m.porto, RESPIRO_IN_CROP);
      if (adjustment === 0) break;
      m = await measureCropOfTarget(link, adjustment);
    }
    expect(m.position, "o `::before` do link não é posicionado: não há alvo declarado para medir").toBe("absolute");
    expect(m.altura, "altura do alvo de toque (::before): caixa do text-xs + 2× `-inset-3.5`").toBeGreaterThanOrEqual(
      FLOOR_OF_TAP - 0.5,
    );
    expect(
      caixaInteiraNoRecorte(m.caixa, m.porto),
      `o alvo não está inteiro no recorte (topo da caixa ${m.caixa.top.toFixed(2)}px, topo do recorte ${m.porto.top.toFixed(2)}px, rolagem ${m.rolagem.toFixed(0)}px): a régua mediria o recorte, não o alvo`,
    ).toBe(true);
    expect(m.acima, `${m.toque}px acima do centro não cai no link`).toBe(true);
    expect(m.abaixo, `${m.toque}px abaixo do centro não cai no link`).toBe(true);
    expect(m.acimaFora, `controle: ${m.controle}px acima ainda cai no link`).toBe(false);
    expect(m.abaixoFora, `controle: ${m.controle}px abaixo ainda cai no link`).toBe(false);
    await page.screenshot({ path: path.join(EVIDENCE, "05-ver-conversa.png") });
  });
});
