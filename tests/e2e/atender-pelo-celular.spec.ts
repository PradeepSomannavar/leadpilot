import { execFileSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { strToU8, zipSync } from "fflate";
import { test, expect, type Page, type Request as PedidoDeRede, type Response as RespostaDeRede } from "./helpers/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { provarTranscricaoOpenRouter } from "./helpers/openrouter-stt-real";

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, trace: "off", video: "off" });
test.describe.configure({ timeout: 120_000 });

interface E2Ecredentials {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const credentials = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as E2Ecredentials;
const EVIDENCE = path.join(process.cwd(), "evidence", "atender-pelo-celular-20261021");
fs.mkdirSync(EVIDENCE, { recursive: true });

const HEIGHT = 844;
const WIDTH = 390;

const credentialsLocal1 = credenciaisSupabaseDeTeste();
const db = createClient(credentialsLocal1.url, credentialsLocal1.serviceRole, {
  auth: { persistSession: false },
});

test("OpenRouter STT — OGG/Opus by real processor, storage and workers, synthetic HTTP provider", async ({ page }, info) => {
  await provarTranscricaoOpenRouter(page, info);
});

const suffix = randomUUID().slice(0, 8);
const name = `Cliente celular F2 ${suffix}`;
let orgId = "";
let channel = "";
let contact = "";
let conversation = "";

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return (date as { id: string }).id;
}

async function insertMany(table: string, rows: Record<string, unknown>[]): Promise<void> {
  const { error } = await db.from(table).insert(rows);
  if (error) throw new Error(`${table}: ${error.message}`);
}

test.beforeAll(async () => {
  const { data: date, error } = await db
    .from("user_organizations")
    .select("organization_id")
    .eq("user_id", credentials.users.agent!.id)
    .limit(1)
    .maybeSingle();
  if (error || !date) throw new Error(`organização do agente: ${error?.message ?? "não achei"}`);
  orgId = (date as { organization_id: string }).organization_id;

  channel = await insert("channel_sessions", {
    organization_id: orgId,
    waha_session_name: `f2-celular-${suffix}`,
    display_name: `Canal celular ${suffix}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  contact = await insert("contacts", {
    organization_id: orgId,
    name: name,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
  });
  conversation = await insert("conversations", {
    organization_id: orgId,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    last_message_at: new Date().toISOString(),
  });
  const now = Date.now();
  await insertMany(
    "messages",
    Array.from({ length: 24 }, (_, i) => ({
      organization_id: orgId,
      contact_id: contact,
      conversation_id: conversation,
      channel_session_id: channel,
      direction: "inbound",
      type: "text",
      status: "received",
      body: `Mensagem ${i + 1} do cliente ${suffix}, com texto bastante para ocupar uma linha inteira`,
      sent_at: new Date(now - (24 - i) * 60_000).toISOString(),
      external_id: `f2-celular-${suffix}-${i}`,
    })),
  );
});

test.afterAll(async () => {
  if (conversation) await db.from("conversations").delete().eq("id", conversation);
  if (contact) await db.from("contacts").delete().eq("id", contact);
  if (channel) await db.from("channel_sessions").delete().eq("id", channel);
});

async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(credentials.users.agent!.email);
  await page.locator("#password").fill(credentials.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
  const tap = await page.evaluate(() => window.matchMedia("(pointer: coarse)").matches);
  expect(tap, "o navegador do teste não emula toque — nada aqui mediria o celular").toBe(true);
}

const line = (page: Page) => page.locator(`button[data-conversation-id="${conversation}"]`);
const wire = (page: Page) => page.getByTestId("chat-thread");
const returnValue = (page: Page) => page.getByRole("button", { name: "Conversations", exact: true });

async function openPelalist(page: Page): Promise<void> {
  await page.goto("/app/inbox?filter=all");
  await page.getByLabel("Search conversations").fill(suffix);
  await expect(line(page)).toBeVisible({ timeout: 60_000 });
  await line(page).tap();
  await esperarconversation(page);
}

async function esperarconversation(page: Page): Promise<void> {
  await page.waitForURL(new RegExp(`id=${conversation}`), { timeout: 30_000 });
  await expect(page.getByTestId("message-bubble").first()).toBeVisible({ timeout: 30_000 });
}

async function measureLayer(page: Page) {
  return wire(page).evaluate((el) => {
    let column: HTMLElement | null = el as HTMLElement;
    while (column && getComputedStyle(column).position !== "fixed") column = column.parentElement;
    const r = column?.getBoundingClientRect();
    const inside = (x: number, y: number) => {
      const target = document.elementFromPoint(x, y);
      return !!(column && target && column.contains(target));
    };
    const faixas = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--faixas-de-cima") || "0",
    );
    const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensagem"]');
    const childrenOfComposer = Array.from(field?.parentElement?.children ?? []);
    return {
      fixa: !!column,
      topo: r?.top ?? -1,
      base: r?.bottom ?? -1,
      faixas,
      cobreTopBar: inside(195, faixas + 28),
      cobreAbas: inside(195, window.innerHeight - 14),
      larguraDoBody: document.body.scrollWidth,
      estouroDaColuna: column ? column.scrollWidth - column.clientWidth : -1,
      direitaDoComposer: childrenOfComposer.length
        ? Math.max(...childrenOfComposer.map((f) => f.getBoundingClientRect().right))
        : -1,
      fonteDoCampo: field ? parseFloat(getComputedStyle(field).fontSize) : 0,
      alturaDoFio: el.getBoundingClientRect().height,
    };
  });
}

test.describe("answer on cell phone", () => {
  test("A-1 the conversation takes up the entire screen and covers the bars", async ({ page }) => {
    await signIn(page);
    await openPelalist(page);
    const sourceOfSearch = await page.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>('input[aria-label="Buscar conversas"]');
      return field ? parseFloat(getComputedStyle(field).fontSize) : 0;
    });
    expect(sourceOfSearch, "busca com menos de 16px amplia a página no iPhone").toBeGreaterThanOrEqual(16);

    const m = await measureLayer(page);
    expect(m.fixa, "a conversa não virou camada fixa").toBe(true);
    expect(Math.abs(m.topo - m.faixas), `topo ${m.topo} ≠ faixas ${m.faixas}`).toBeLessThanOrEqual(1);
    expect(Math.abs(m.base - HEIGHT), `base ${m.base}`).toBeLessThanOrEqual(1);
    expect(m.cobreTopBar, "a barra de cima aparece por cima da conversa").toBe(true);
    expect(m.cobreAbas, "a barra de abas aparece por cima da conversa").toBe(true);
    expect(m.larguraDoBody).toBeLessThanOrEqual(WIDTH);
    expect(m.estouroDaColuna, "algo dentro da conversa estoura na horizontal").toBeLessThanOrEqual(1);
    expect(m.direitaDoComposer, "a fileira do composer não foi achada").toBeGreaterThan(0);
    expect(m.direitaDoComposer, "o composer passa da borda direita").toBeLessThanOrEqual(WIDTH);
    expect(m.fonteDoCampo, "campo de mensagem com menos de 16px amplia a página no iPhone").toBeGreaterThanOrEqual(16);
    const focusHidden = await page.evaluate(() => {
      const active = document.activeElement;
      return !!active && active !== document.body && getComputedStyle(active).visibility === "hidden";
    });
    expect(focusHidden, "o foco ficou na lista escondida atrás da conversa").toBe(false);
    test.info().annotations.push({ type: "altura-do-fio", description: String(m.alturaDoFio) });
    expect(m.alturaDoFio).toBeGreaterThanOrEqual(300);
    await page.screenshot({ path: path.join(EVIDENCE, "a1-tela-cheia.png") });
  });

  test("A-2 targets with 44px and Assume first, within the screen", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);

    for (const nameLocal1 of ["Conversations", "Card"]) {
      const r = await page.getByRole("button", { name: nameLocal1, exact: true }).boundingBox();
      expect(r, `"${nameLocal1}" não está na tela`).not.toBeNull();
      expect(r!.height, `"${nameLocal1}" com ${r!.height}px de altura`).toBeGreaterThanOrEqual(44);
      expect(r!.width, `"${nameLocal1}" com ${r!.width}px de largura`).toBeGreaterThanOrEqual(44);
    }

    const queue = await page
      .getByRole("button", { name: "Transfer", exact: true })
      .evaluate((button) => {
        const bar = button.parentElement!;
        const children = Array.from(bar.children)
          .map((f) => ({ texto: (f as HTMLElement).innerText.trim(), r: f.getBoundingClientRect() }))
          .filter((f) => f.r.width > 0 && f.r.height > 0);
        return children.map((f) => ({ texto: f.texto, esquerda: f.r.left, direita: f.r.right, altura: f.r.height }));
      });
    const baixos = queue.filter((f) => f.altura < 44);
    expect(baixos, "botão da fileira de ações abaixo de 44px").toEqual([]);
    const assume = queue.find((f) => f.texto === "Take over");
    expect(assume, "Assumir não está na fileira").toBeTruthy();
    expect(assume!.esquerda).toBeGreaterThanOrEqual(0);
    expect(assume!.direita).toBeLessThanOrEqual(WIDTH);
    const moreLeft = Math.min(...queue.map((f) => f.esquerda));
    expect(Math.abs(assume!.esquerda - moreLeft), "Assumir não é o primeiro da fileira").toBeLessThanOrEqual(1);
  });

  test("A-8 the contact sheet opens with 44px targets", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);

    await page.getByRole("button", { name: "Card", exact: true }).tap();
    const ficha = page.getByRole("dialog");
    await expect(ficha.getByRole("button", { name: "New deal", exact: true })).toBeVisible({ timeout: 20_000 });
    await ficha.getByRole("button", { name: "Contact tags", exact: true }).tap();
    await expect(ficha.getByPlaceholder("New tag…").first()).toBeVisible();

    const alvos = [
      { nome: "Contact tags", local: ficha.getByRole("button", { name: "Contact tags", exact: true }), largura: false },
      { nome: "New deal", local: ficha.getByRole("button", { name: "New deal", exact: true }), largura: false },
      { nome: "View contact", local: ficha.getByRole("link", { name: "View contact" }), largura: false },
      { nome: "Add tag", local: ficha.getByRole("button", { name: "Add tag", exact: true }), largura: true },
      { nome: "New tag…", local: ficha.getByPlaceholder("New tag…"), largura: false },
    ];
    const pequenos: string[] = [];
    for (const target of alvos) {
      const n = await target.local.count();
      expect(n, `"${target.nome}" não está na ficha`).toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        await target.local.nth(i).scrollIntoViewIfNeeded();
        const r = await target.local.nth(i).boundingBox();
        expect(r, `"${target.nome}" #${i} sem caixa`).not.toBeNull();
        if (r!.height < 44) pequenos.push(`${target.nome} #${i}: ${r!.height}px de altura`);
        if (target.largura && r!.width < 44) pequenos.push(`${target.nome} #${i}: ${r!.width}px de largura`);
      }
    }
    expect(pequenos, "alvo da ficha abaixo de 44px no celular").toEqual([]);
    await page.screenshot({ path: path.join(EVIDENCE, "a8-ficha-alvos-de-toque.png") });
  });

  test("A-3 going back through the screen does not reopen the conversation when the browser returns", async ({ page }) => {
    await signIn(page);
    await page.goto("/app/inbox?filter=mine");
    await openPelalist(page);

    await returnValue(page).tap();
    await expect(line(page)).toBeVisible();
    expect(page.url()).not.toContain("id=");

    await page.goBack();
    expect(page.url(), "o voltar do navegador reabriu a conversa").not.toContain("id=");
    expect(page.url()).toContain("filter=mine");
    await expect(wire(page)).toBeHidden();
  });

  test("A-4 returning from a direct link does not grow the history", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    const before = await page.evaluate(() => window.history.length);

    await returnValue(page).tap();
    await page.getByLabel("Search conversations").fill(suffix);
    await expect(line(page)).toBeVisible({ timeout: 60_000 });
    expect(page.url()).not.toContain("id=");
    expect(await page.evaluate(() => window.history.length), "voltar empilhou uma entrada").toBe(before);
  });

  test("A-5 the system back gesture returns the list", async ({ page }) => {
    await signIn(page);
    await openPelalist(page);
    await page.goBack();
    await expect(line(page)).toBeVisible();
    expect(page.url()).not.toContain("id=");
    await expect(wire(page)).toBeHidden();
  });

  test("A-6 with WhatsApp disconnected, the document fits and the banner remains visible", async ({ page }) => {
    const caido = await insert("channel_sessions", {
      organization_id: orgId,
      waha_session_name: `f2-caido-${suffix}`,
      display_name: `Caído ${suffix}`,
      status: "FAILED",
      webhook_secret_encrypted: "\\x00",
    });
    try {
      await signIn(page);
      await page.goto("/app/inbox?filter=all");
      const range = page.getByRole("alert").filter({ hasText: "nenhuma mensagem entra nem sai" });
      await expect(range).toBeVisible({ timeout: 30_000 });

      const scroll = await page.evaluate(() => {
        window.scrollTo(0, 10_000);
        return {
          rolou: window.scrollY,
          documento: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
          janela: window.innerHeight,
        };
      });
      expect(scroll.rolou, "a página rola: a faixa empurrou a casca para fora da tela").toBeLessThanOrEqual(1);
      expect(scroll.documento).toBeLessThanOrEqual(scroll.janela + 1);
      await page.screenshot({ path: path.join(EVIDENCE, "a6-lista-com-faixa.png") });

      await page.getByLabel("Search conversations").fill(suffix);
      await expect(line(page)).toBeVisible({ timeout: 60_000 });
      await line(page).tap();
      await esperarconversation(page);

      const m = await range.evaluate((el) => {
        const involucro = el.parentElement!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        let column: HTMLElement | null = document.querySelector('[data-testid="chat-thread"]');
        while (column && getComputedStyle(column).position !== "fixed") column = column.parentElement;
        const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const field = document.querySelector('textarea[aria-label="Mensagem"]')!.getBoundingClientRect();
        return {
          baseDasFaixas: involucro.bottom,
          topoDaCamada: column?.getBoundingClientRect().top ?? -1,
          faixaPorCima: el.contains(target),
          baseDoCampo: field.bottom,
        };
      });
      expect(Math.abs(m.topoDaCamada - m.baseDasFaixas), JSON.stringify(m)).toBeLessThanOrEqual(1);
      expect(m.faixaPorCima, "a conversa cobriu o aviso de canal desconectado").toBe(true);
      expect(m.baseDoCampo, "o composer saiu pela borda de baixo").toBeLessThanOrEqual(HEIGHT);
      const barOfReturn = await returnValue(page).boundingBox();
      expect(barOfReturn!.y).toBeGreaterThanOrEqual(m.baseDasFaixas - 1);
      await page.screenshot({ path: path.join(EVIDENCE, "a6-conversa-com-faixa.png") });

      await returnValue(page).tap();
      await expect(line(page)).toBeVisible();
      const top = await range.evaluate((el) => {
        const space = document.createElement("div");
        space.style.height = "3000px";
        document.querySelector("main")!.appendChild(space);
        window.scrollTo(0, 1500);
        const header = Array.from(document.querySelectorAll("header")).find(
          (h) => getComputedStyle(h).position === "sticky",
        )!;
        const bar = header.getBoundingClientRect();
        const target = document.elementFromPoint(bar.left + bar.width / 2, bar.top + 4);
        return {
          rolou: window.scrollY,
          baseDasFaixas: el.parentElement!.getBoundingClientRect().bottom,
          topoDaBarra: bar.top,
          barraPorCima: !!target && header.contains(target),
        };
      });
      expect(top.rolou, "o espaçador não fez a página rolar — o caso não mediu nada").toBeGreaterThan(100);
      expect(Math.abs(top.topoDaBarra - top.baseDasFaixas), JSON.stringify(top)).toBeLessThanOrEqual(1);
      expect(top.barraPorCima, "a faixa cobre o topo da barra de cima").toBe(true);
    } finally {
      await db.from("channel_sessions").delete().eq("id", caido);
      const { data: left } = await db.from("channel_sessions").select("id").eq("id", caido);
      expect(left ?? [], "a conexão caída semeada vazaria para as specs seguintes").toEqual([]);
    }
  });

  test("A-7 keyboard open: composer and last balloon visible, actions off", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    await expect(page.getByRole("button", { name: "Transfer", exact: true })).toBeVisible();

    await page.getByLabel("Message", { exact: true }).tap();
    try {
      await page.setViewportSize({ width: WIDTH, height: 500 });
      await expect(page.locator("[data-teclado-aberto]")).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Transfer", exact: true })).toBeHidden();

      await expect
        .poll(
          () =>
            wire(page).evaluate((el) => {
              const rolador = el.querySelector<HTMLElement>(".overflow-y-auto")!.getBoundingClientRect();
              const bubbles = el.querySelectorAll('[data-testid="message-bubble"]');
              const last = bubbles[bubbles.length - 1]!.getBoundingClientRect();
              const field = document.querySelector('textarea[aria-label="Mensagem"]')!.getBoundingClientRect();
              return last.bottom <= rolador.bottom + 1 && last.top < rolador.bottom && field.bottom <= 501;
            }),
          { message: "o último balão ou o composer ficou fora da área visível com o teclado aberto" },
        )
        .toBe(true);
      await page.screenshot({ path: path.join(EVIDENCE, "a7-teclado-aberto.png") });
    } finally {
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    }
  });

  test("B-1 every conversation field uses 16px or more", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    await page.getByRole("button", { name: "Search this conversation", exact: true }).tap();
    await expect(page.getByLabel("Search loaded messages")).toBeVisible();
    const fields = await wire(page).evaluate((wireEl) => {
      let layer: HTMLElement | null = wireEl as HTMLElement;
      while (layer && getComputedStyle(layer).position !== "fixed") layer = layer.parentElement;
      return Array.from(
        (layer ?? document.body).querySelectorAll<HTMLElement>(
          'textarea, select, input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="hidden"])',
        ),
      )
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => ({
          campo: el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.tagName,
          px: parseFloat(getComputedStyle(el).fontSize),
        }));
    });
    expect(fields.map((c) => c.campo)).toEqual(
      expect.arrayContaining(["Message", "Search loaded messages"]),
    );
    expect(fields.filter((c) => c.px < 16), "campo com menos de 16px amplia a página no iPhone").toEqual([]);
  });

  test("B-2 return key breaks line; the button is the one who sends", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    const field = page.getByLabel("Message", { exact: true });
    const before = await page.getByTestId("message-bubble").count();

    await field.tap();
    await page.keyboard.type("linha 1");
    await page.keyboard.press("Enter");
    await page.keyboard.type("linha 2");
    await expect(field).toHaveValue("linha 1\nlinha 2");
    await page.waitForTimeout(1_000);
    expect(await page.getByTestId("message-bubble").count(), "o Enter enviou").toBe(before);

    const send = page.getByRole("button", { name: "Send", exact: true });
    const r = await send.boundingBox();
    expect(r, "Enviar não está na tela").not.toBeNull();
    expect(r!.width).toBeGreaterThanOrEqual(44);
    expect(r!.height).toBeGreaterThanOrEqual(44);
    await send.tap();
    await expect(field).toHaveValue("");
    await expect.poll(() => page.getByTestId("message-bubble").count()).toBe(before + 1);
    await page.screenshot({ path: path.join(EVIDENCE, "b2-retorno-quebra-linha.png") });
  });

  test("B-3 44px targets, nothing above Send and no emoji button", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);

    const measure = async (nameLocal1: string, width: boolean) => {
      const r = await page.getByRole("button", { name: nameLocal1, exact: true }).boundingBox();
      expect(r, `"${nameLocal1}" não está na tela`).not.toBeNull();
      expect(r!.height, `"${nameLocal1}" com ${r!.height}px de altura`).toBeGreaterThanOrEqual(44);
      if (width) expect(r!.width, `"${nameLocal1}" com ${r!.width}px de largura`).toBeGreaterThanOrEqual(44);
    };
    await measure("Attach", true);
    await measure("Record audio", true);
    await measure("Reply", false);
    await measure("Internal note", false);
    await expect(page.getByRole("button", { name: "Emoji", exact: true })).toBeHidden();

    await page.getByLabel("Message", { exact: true }).fill("oi");
    await measure("Send", true);
    const free = await page.getByRole("button", { name: "Send", exact: true }).evaluate((b) => {
      const r = b.getBoundingClientRect();
      const target = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!target && b.contains(target);
    });
    expect(free, "algo flutua por cima do botão Enviar").toBe(true);
    await page.getByLabel("Message", { exact: true }).fill("");

    const options = page.getByTestId("message-bubble").first().getByRole("button", { name: "Message options" });
    await options.evaluate((b) => b.scrollIntoView({ block: "center" }));
    const match = await options.evaluate((b) => {
      const r = b.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      return [[20, 0], [-20, 0], [0, 20], [0, -20]].map(([dx, dy]) => {
        const target = document.elementFromPoint(cx + dx!, cy + dy!);
        return { dx, dy, acerta: !!target && b.contains(target) };
      });
    });
    expect(match.filter((p) => !p.acerta), "a setinha das opções tem menos de 44px de área de toque").toEqual([]);

    await options.tap();
    await page.getByRole("menuitem", { name: /Responder a esta mensagem/i }).tap();
    await measure("Cancel reply", true);
  });

  test("B-4 attach an image: the preview fits in 390 and the sending becomes a balloon", async ({ page }) => {
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    const before = await page.getByTestId("message-bubble").count();

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
      "base64",
    );
    await page
      .locator('input[type="file"][accept^="image/"]')
      .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png });
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const r = await dialog.boundingBox();
    expect(r!.x, "a prévia sai pela esquerda").toBeGreaterThanOrEqual(0);
    expect(r!.x + r!.width, "a prévia sai pela direita").toBeLessThanOrEqual(WIDTH);
    await page.screenshot({ path: path.join(EVIDENCE, "b4-previa-do-anexo.png") });

    await dialog.getByRole("button", { name: "Send", exact: true }).tap();
    await expect(dialog).toBeHidden({ timeout: 30_000 });
    await expect.poll(() => page.getByTestId("message-bubble").count()).toBe(before + 1);
    await expect(page.getByTestId("message-bubble").last().locator("img")).toHaveCount(1);
  });

  test("B-5 audio that the device does not play becomes AAC and plays via blob:", async ({ page }) => {
    const ogg = execFileSync("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=20",
      "-c:a", "libopus", "-f", "ogg", "pipe:1",
    ]);
    const pathLocal = `${orgId}/${conversation}/in-f2-${suffix}.ogg`;
    const { error: errorOfUpload } = await db.storage
      .from("whatsapp-media")
      .upload(pathLocal, ogg, { contentType: "audio/ogg; codecs=opus", upsert: true });
    if (errorOfUpload) throw new Error(`storage: ${errorOfUpload.message}`);
    const audio = await insert("messages", {
      organization_id: orgId,
      contact_id: contact,
      conversation_id: conversation,
      channel_session_id: channel,
      direction: "inbound",
      type: "audio",
      status: "received",
      media_mime: "audio/ogg; codecs=opus",
      media_storage_path: pathLocal,
      media_size_bytes: ogg.length,
      sent_at: new Date().toISOString(),
      external_id: `f2-celular-${suffix}-audio`,
    });
    try {
      await page.addInitScript(() => {
        const original = HTMLMediaElement.prototype.canPlayType;
        HTMLMediaElement.prototype.canPlayType = function (type: string) {
          return /ogg|opus|webm/i.test(type) ? "" : original.call(this, type);
        };
        const tapLocal = HTMLMediaElement.prototype.play;
        (window as unknown as { __plays: string[] }).__plays = [];
        HTMLMediaElement.prototype.play = function () {
          (window as unknown as { __plays: string[] }).__plays.push(this.src);
          return tapLocal.call(this);
        };
      });
      await signIn(page);
      await page.goto(`/app/inbox?filter=all&id=${conversation}`);
      await esperarconversation(page);

      const response = page.waitForResponse((r) => r.url().includes(`/messages/${audio}/media?formato=aac`));
      await page.getByRole("button", { name: "Play audio" }).tap();
      const r = await response;
      expect(r.status()).toBe(200);
      expect(r.headers()["content-type"]).toBe("audio/mp4");
      expect(r.headers()["cache-control"]).toContain("no-store");
      const body = await (await page.request.get(r.url())).body();
      expect(body.subarray(4, 8).toString("latin1"), "a resposta não é MP4").toBe("ftyp");
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __plays: string[] }).__plays))
        .toContainEqual(expect.stringMatching(/^blob:/));

      const aac = await page.evaluate(() =>
        document.createElement("audio").canPlayType('audio/mp4; codecs="mp4a.40.2"'),
      );
      const pause = page.getByRole("button", { name: "Pause audio" });
      const indisponivel = page.getByText("Media unavailable", { exact: false });
      await expect(pause.or(indisponivel).first()).toBeVisible({ timeout: 15_000 });
      const outcome = (await pause.count()) > 0 ? "tocando" : "indisponível";
      test.info().annotations.push({
        type: "B-5 desfecho",
        description: `canPlayType(AAC) do executor = "${aac}"; player ${outcome}`,
      });
      if (aac !== "") expect(outcome, "o executor toca AAC e o player não tocou").toBe("tocando");
    } finally {
      await db.from("messages").delete().eq("id", audio);
      await db.storage.from("whatsapp-media").remove([pathLocal]);
    }
  });

  test("B-6 open keyboard: cue panel comes out of the front", async ({ page }) => {
    await page.route(`**/api/v1/conversations/${conversation}/draft-reply`, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      await route.fulfill({
        json: {
          data: {
            drafts: [
              {
                id: "00000000-0000-4000-8000-0000000000b6",
                revision: "1",
                status: "pending",
                original_body: `Sugestão de resposta ${suffix}`,
                edited_body: null,
                error_code: null,
                proposals: [],
              },
            ],
          },
        },
      });
    });
    await signIn(page);
    await page.goto(`/app/inbox?filter=all&id=${conversation}`);
    await esperarconversation(page);
    const panel = page.getByLabel("Agent assistance");
    await expect(panel, "o painel de sugestão não aparece com o teclado fechado").toBeVisible();

    await page.getByLabel("Message", { exact: true }).tap();
    try {
      await page.setViewportSize({ width: WIDTH, height: 500 });
      await expect(page.locator("[data-teclado-aberto]")).toHaveCount(1);
      await expect(panel).toBeHidden();
      await page.screenshot({ path: path.join(EVIDENCE, "b6-teclado-sem-painel.png") });
    } finally {
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
    }
  });
});


test.describe("received documents: label and saved file (#2613)", () => {
  test("XLSX/PDF preserve name with accent and bytes; MIME-only has readable label", async ({ page }) => {
    const parts = {
      "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Controle" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Controle sintético</t></is></c></row></sheetData></worksheet>',
    };
    const xlsx = Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)]))));
    const files = [
      { nome: "Relatório sintético.xlsx", ext: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: xlsx },
      { nome: "Orçamento sintético.pdf", ext: "pdf", mime: "application/pdf", bytes: fs.readFileSync(path.join(process.cwd(), "tests/fixtures/sample-text.pdf")) },
    ];
    const messages: string[] = [];
    const paths: string[] = [];
    try {
      for (const file of files) {
        const id = randomUUID();
        const pathLocal = `${orgId}/${conversation}/${id}.${file.ext}`;
        paths.push(pathLocal);
        const upload = await db.storage.from("whatsapp-media").upload(pathLocal, file.bytes, { contentType: file.mime });
        expect(upload.error).toBeNull();
        messages.push(await insert("messages", {
          id, organization_id: orgId, conversation_id: conversation, contact_id: contact, channel_session_id: channel,
          type: "document", direction: "inbound", status: "received", sent_at: new Date().toISOString(),
          media_mime: file.mime, media_storage_path: pathLocal, media_size_bytes: file.bytes.length,
          metadata: { media_filename: file.nome }, external_id: `documento-${id}`,
        }));
      }
      const withoutname = randomUUID();
      const caminhowithoutname = `${orgId}/${conversation}/${withoutname}.bin`;
      paths.push(caminhowithoutname);
      const uploadwithoutname = await db.storage.from("whatsapp-media").upload(caminhowithoutname, xlsx, { contentType: files[0]!.mime });
      expect(uploadwithoutname.error).toBeNull();
      messages.push(await insert("messages", {
        id: withoutname,
        organization_id: orgId, conversation_id: conversation, contact_id: contact, channel_session_id: channel,
        type: "document", direction: "inbound", status: "received", sent_at: new Date().toISOString(),
        media_mime: files[0]!.mime, media_storage_path: caminhowithoutname, media_size_bytes: xlsx.length,
        metadata: {}, external_id: `mime-only-${suffix}`,
      }));
      await signIn(page);
      await page.goto(`/app/inbox?filter=all&id=${conversation}`);
      await esperarconversation(page);
      const labelMime = page.getByText("Documento XLSX", { exact: true });
      await expect(labelMime).toBeVisible();
      const measureLabelMime = () => labelMime.evaluate((label) => ({
        larguraVisivel: label.clientWidth,
        larguraDoTexto: label.scrollWidth,
        semTruncamento: label.scrollWidth <= label.clientWidth,
      }));
      await expect.poll(async () => (await measureLabelMime()).semTruncamento, {
        message: "o rótulo Documento XLSX precisa mostrar o formato inteiro no celular",
      }).toBe(true);
      const labelMimeMeasured = await measureLabelMime();
      for (const [i, file] of files.entries()) {
        await expect(page.getByText(file.nome, { exact: true })).toBeVisible();
        await expect(page.getByText(file.nome, { exact: true })).toHaveAttribute("title", file.nome);
        const downloadLocal = page.getByRole("link", { name: new RegExp(`^Baixar ${file.nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
        await expect(downloadLocal).toHaveAttribute("href", `/api/v1/messages/${messages[i]}/media?baixar=1`);
        const preview = await page.request.get(`/api/v1/messages/${messages[i]}/media`, { maxRedirects: 0 });
        expect(preview.status()).toBe(302);
        expect(new URL(preview.headers()["location"]!).searchParams.has("download")).toBe(false);
        const context = page.context();
        const medirtarget = () => downloadLocal.evaluate((link) => {
          const r = link.getBoundingClientRect();
          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;
          const target = document.elementFromPoint(x, y);
          const leftLocal = Math.max(0, r.left);
          const right = Math.min(window.innerWidth, r.right);
          const top = Math.max(0, r.top);
          const background = Math.min(window.innerHeight, r.bottom);
          const hasCrop = right > leftLocal && background > top;
          const cropX = hasCrop ? (leftLocal + right) / 2 : null;
          const cropY = hasCrop ? (top + background) / 2 : null;
          const targetOfCrop = cropX !== null && cropY !== null
            ? document.elementFromPoint(cropX, cropY) : null;
          const bubble = link.closest('[data-testid="message-bubble"]');
          const menu = bubble?.querySelector('button[aria-label="Opções da mensagem"]');
          const boxOfBubble = bubble?.getBoundingClientRect();
          const card = link.parentElement?.getBoundingClientRect();
          const match = (element: Element | null | undefined) => {
            if (!element) return [];
            const box = element.getBoundingClientRect();
            const cx = box.left + box.width / 2;
            const cy = box.top + box.height / 2;
            return [[20, 0], [-20, 0], [0, 20], [0, -20]].map(([dx, dy]) => {
              const point = document.elementFromPoint(cx + dx!, cy + dy!);
              return !!point && element.contains(point);
            });
          };
          return {
            x, y, largura: r.width, altura: r.height,
            viewportLargura: window.innerWidth, viewportAltura: window.innerHeight,
            visualLargura: window.visualViewport?.width ?? window.innerWidth,
            visualAltura: window.visualViewport?.height ?? window.innerHeight,
            centroNaViewport: x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight,
            linkNoCentro: !!target && link.contains(target),
            opcoesNoCentro: !!target?.closest('button[aria-label="Opções da mensagem"]'),
            tagNoCentro: target?.tagName ?? null,
            recorteX: cropX, recorteY: cropY,
            linkNoCentroDoRecorte: !!targetOfCrop && link.contains(targetOfCrop),
            opcoesNoCentroDoRecorte: !!targetOfCrop?.closest('button[aria-label="Opções da mensagem"]'),
            tagNoCentroDoRecorte: targetOfCrop?.tagName ?? null,
            acertoDoDownload: match(link),
            acertoDoMenu: match(menu),
            cartaoDentroDaBolha: !!card && !!boxOfBubble
              && card.left >= boxOfBubble.left && card.right <= boxOfBubble.right,
            paginaSemOverflowHorizontal: document.documentElement.scrollWidth <= window.innerWidth,
          };
        });
        type MeasurementDotarget = Awaited<ReturnType<typeof medirtarget>>;
        const observado = {
          rotuloMime: labelMimeMeasured,
          ponto: null as MeasurementDotarget | null,
          pontoDepois: null as MeasurementDotarget | null,
          paginasNovasNoContexto: 0,
          toqueConcluiu: null as boolean | null,
          eventoRecebido: null as boolean | null,
          downloadNaPaginaOriginal: null as boolean | null,
          respostas: [] as Array<{ tipo: "rota" | "storage"; status: number; attachment: boolean; parametroDownload: boolean; nomeNoParametro: boolean }>,
          falhasDeRede: [] as Array<"rota" | "storage">,
        };
        const typeDaurl = (value: string): "rota" | "storage" | null => {
          try {
            const u = new URL(value);
            if (u.pathname === `/api/v1/messages/${messages[i]}/media` && u.searchParams.get("baixar") === "1") return "rota";
            if (u.pathname.endsWith(`/whatsapp-media/${paths[i]}`)) return "storage";
          } catch { /* An invalid URL should end up in the error report. */ }
          return null;
        };
        const responseOfGesto = (r: RespostaDeRede) => {
          const type = typeDaurl(r.url());
          if (!type) return;
          const headers = r.headers();
          let destination: URL | null = null;
          try { destination = new URL(headers.location ?? r.url(), r.url()); } catch { /* We only record flags. */ }
          observado.respostas.push({
            tipo: type, status: r.status(),
            attachment: /^attachment(?:;|$)/i.test(headers["content-disposition"] ?? ""),
            parametroDownload: destination?.searchParams.has("download") ?? false,
            nomeNoParametro: destination?.searchParams.get("download") === file.nome,
          });
        };
        const failureOfGesto = (r: PedidoDeRede) => {
          const type = typeDaurl(r.url());
          if (type) observado.falhasDeRede.push(type);
        };
        const novapage = () => { observado.paginasNovasNoContexto += 1; };
        context.on("response", responseOfGesto);
        context.on("requestfailed", failureOfGesto);
        context.on("page", novapage);
        try {
          await downloadLocal.scrollIntoViewIfNeeded();
          observado.ponto = await medirtarget();
          const [event, tap] = await Promise.allSettled([
            context.waitForEvent("download", { predicate: (d) => typeDaurl(d.url()) !== null, timeout: 30_000 }),
            downloadLocal.tap({ timeout: 30_000 }),
          ]);
          observado.toqueConcluiu = tap.status === "fulfilled";
          observado.eventoRecebido = event.status === "fulfilled";
          if (tap.status === "rejected") throw tap.reason;
          if (event.status === "rejected") throw event.reason;
          const download = event.value;
          observado.downloadNaPaginaOriginal = download.page() === page;
          expect(download.suggestedFilename()).toBe(file.nome);
          expect((await download.failure()) === null).toBe(true);
          const saved = await download.path();
          expect(Boolean(saved)).toBe(true);
          expect(fs.readFileSync(saved!).equals(file.bytes)).toBe(true);
          expect(observado.ponto?.largura).toBeGreaterThanOrEqual(44);
          expect(observado.ponto?.altura).toBeGreaterThanOrEqual(44);
          expect(observado.ponto?.acertoDoDownload).toEqual([true, true, true, true]);
          expect(observado.ponto?.acertoDoMenu).toEqual([true, true, true, true]);
          expect(observado.ponto?.centroNaViewport).toBe(true);
          expect(observado.ponto?.cartaoDentroDaBolha).toBe(true);
          expect(observado.ponto?.paginaSemOverflowHorizontal).toBe(true);
        } finally {
          try { observado.pontoDepois = await medirtarget(); } catch { /* The page may have closed; do not record a raw error. */ }
          context.off("response", responseOfGesto);
          context.off("requestfailed", failureOfGesto);
          context.off("page", novapage);
          const nameOfReceipt = `documento-download-${i + 1}-observado.json`;
          const receipt = JSON.stringify(observado, null, 2);
          const saida = test.info().outputPath(nameOfReceipt);
          fs.mkdirSync(path.dirname(saida), { recursive: true });
          fs.writeFileSync(saida, receipt);
          const evidence = path.join("evidence", "documento-3511-01a178b3");
          fs.mkdirSync(evidence, { recursive: true });
          await page.screenshot({ path: path.join(evidence, `documento-download-${i + 1}-antes-limpeza.png`) });
          fs.writeFileSync(path.join(evidence, nameOfReceipt), receipt);
          await test.info().attach(`documento-download-${i + 1}-observado`, { path: saida, contentType: "application/json" });
        }
      }
      fs.mkdirSync("evidence/documento-3511-01a178b3", { recursive: true });
      await page.screenshot({ path: "evidence/documento-3511-01a178b3/documentos-no-inbox.png" });
    } finally {
      const limpezas = await Promise.allSettled([
        messages.length ? db.from("messages").delete().eq("organization_id", orgId).in("id", messages) : Promise.resolve({ error: null }),
        paths.length ? db.storage.from("whatsapp-media").remove(paths) : Promise.resolve({ error: null }),
      ]);
      expect(limpezas.every((r) => r.status === "fulfilled" && r.value.error === null), "a prova precisa limpar seus recursos sintéticos").toBe(true);
    }
  });
});
