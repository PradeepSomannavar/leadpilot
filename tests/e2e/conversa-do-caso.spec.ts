import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "casos-vivos", "chat");

const WAIT = 60_000;

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  escalacao: {
    conversation_id: string;
    contact_id: string;
    contact_name: string;
    case_id: string;
    case_title: string;
  };
}

const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function login(page: Page, email: string): Promise<void> {
  let last = "";
  for (let attempt = 1; attempt <= 4; attempt++) {
    await page.goto("/login");
    await expect(page.locator("#email")).toBeVisible({ timeout: WAIT });
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    try {
      await page.waitForURL(/\/app(\/|$)/, { timeout: 25_000 });
      return;
    } catch (errorLocal) {
      last = errorLocal instanceof Error ? errorLocal.message : String(errorLocal);
      await page.waitForTimeout(1_500 * attempt);
    }
  }
  throw new Error(`login de ${email} falhou nas 4 tentativas — última: ${last}`);
}

async function sair(page: Page): Promise<void> {
  await page.context().clearCookies();
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function openCase(page: Page) {
  const row = page.getByTestId("case-item").filter({ hasText: creds.escalacao.case_title });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto("/app/ai/cases");
    try {
      await expect(row).toHaveCount(1, { timeout: attempt === 3 ? WAIT : 20_000 });
      await row.click();
      const chat = page.getByTestId("case-chat");
      await expect(chat).toBeVisible({ timeout: WAIT });
      return chat;
    } catch (errorLocal) {
      if (attempt === 3)
        throw new Error(
          `o caso "${creds.escalacao.case_title}" não apareceu na fila em 3 aberturas. ` +
            "Se o log do servidor tiver `[auth] getUser falhou` com 504, é o serviço de " +
            `autenticação da bancada, não o produto. Original: ${
              errorLocal instanceof Error ? errorLocal.message : String(errorLocal)
            }`,
        );
      await page.waitForTimeout(2_000 * attempt);
    }
  }
  throw new Error("inalcançável");
}

async function setVisibility(modo: "all" | "own_and_unassigned" | "own" | null) {
  const { data: date, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", creds.org_id)
    .single();
  if (error) throw new Error(`não consegui ler settings da org: ${error.message}`);
  const settings = { ...(((date as { settings: Record<string, unknown> }).settings ?? {}) as Record<string, unknown>) };
  if (modo === null) delete settings.visibility_mode;
  else settings.visibility_mode = modo;
  const { error: errorWrite } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", creds.org_id);
  if (errorWrite) throw new Error(`não consegui gravar settings da org: ${errorWrite.message}`);
}

test.describe("talk to the AI that opened the case", () => {
  let visibilityOriginal: "all" | "own_and_unassigned" | "own" | null = null;

  test.beforeAll(async () => {
    const { error } = await admin
      .from("agent_case_chat_messages")
      .delete()
      .eq("organization_id", creds.org_id)
      .eq("case_id", creds.escalacao.case_id);
    if (error) throw new Error(`não consegui limpar a thread do caso: ${error.message}`);

    const { data: date } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", creds.org_id)
      .single();
    const bruto = (date as { settings?: Record<string, unknown> } | null)?.settings
      ?.visibility_mode;
    visibilityOriginal =
      bruto === "all" || bruto === "own" || bruto === "own_and_unassigned" ? bruto : null;
  });

  test.afterAll(async () => {
    await setVisibility(visibilityOriginal);
  });

  test("the team asks, the answer remains, and those who can't see don't see", async ({ page }) => {
    test.setTimeout(300_000);

    await login(page, creds.users.manager!.email);
    const chat = await openCase(page);
    await capture(page, "10-caso-aberto");

    expect(await page.getByTestId("case-chat").count()).toBe(1);

    await expect(
      chat.getByText(/Conversa interna\. O cliente não vê nada disto/),
    ).toBeVisible();

    await expect(
      chat.getByText(/A IA que abriu este caso não está mais no ar/),
      "o painel tem de declarar QUEM está respondendo quando não é o agente do caso",
    ).toBeVisible();
    await expect(
      chat.getByText(/assistente padrão da organização/),
    ).toBeVisible();

    const field = chat.getByTestId("case-chat-campo");
    await expect(field).toHaveValue("");
    const bubblesBefore = await chat.locator("time").count();
    await chat.getByRole("button", { name: "Why didn't the AI resolve this on its own?" }).click();
    await expect(field).toHaveValue("Why didn't the AI resolve this on its own?");
    expect(
      await chat.locator("time").count(),
      "clicar na sugestão não pode gastar uma chamada paga",
    ).toBe(bubblesBefore);

    const brand = `E2E-${Date.now()}`;
    await field.fill(`${brand} por que a IA não resolveu sozinha?`);
    await capture(page, "20-pergunta-digitada");
    await chat.getByTestId("case-chat-enviar").click();

    const myBubble = chat.locator("div").filter({ hasText: brand }).last();
    await expect(myBubble).toBeVisible({ timeout: WAIT });
    await expect(chat.getByText("Team question").first()).toBeVisible({ timeout: WAIT });
    await expect(chat.locator("time").first()).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}T/);

    const responseIa = chat.getByText(/a política permite até 10%/i);
    await expect(responseIa).toBeVisible({ timeout: WAIT });
    await expect(chat.getByText(/^\{"/)).toHaveCount(0);
    await capture(page, "30-resposta-da-ia");

    await page.reload();
    const chatAfter = await openCase(page);
    await expect(chatAfter.getByText(brand)).toBeVisible({ timeout: WAIT });
    await expect(chatAfter.getByText(/a política permite até 10%/i)).toBeVisible({
      timeout: WAIT,
    });

    const measurement = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid="case-chat"]') as HTMLElement | null;
      const button = document.querySelector('[data-testid="case-chat-enviar"]') as HTMLElement | null;
      const fieldEl = document.querySelector('[data-testid="case-chat-campo"]') as HTMLElement | null;
      if (!panel || !button || !fieldEl) return null;
      const r = panel.getBoundingClientRect();
      const rb = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return {
        painel: { x: Math.round(r.x), largura: Math.round(r.width) },
        botao: {
          x: Math.round(rb.x),
          largura: Math.round(rb.width),
          altura: Math.round(rb.height),
          visivel: button.offsetParent !== null,
          fonte: style.fontFamily,
          fundo: style.backgroundColor,
        },
        campo: { largura: Math.round(fieldEl.getBoundingClientRect().width) },
        rolagemHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        janela: { largura: window.innerWidth, altura: window.innerHeight },
      };
    });
    expect(measurement, "os três elementos do painel têm de estar no DOM").not.toBeNull();
    const m = measurement!;
    expect(m.botao.visivel, "o botão Perguntar não está renderizado").toBe(true);
    expect(m.botao.largura).toBeGreaterThan(40);
    expect(m.botao.altura).toBeGreaterThanOrEqual(32);
    expect(m.painel.x).toBeGreaterThanOrEqual(0);
    expect(m.painel.x + m.painel.largura).toBeLessThanOrEqual(m.janela.largura);
    expect(m.rolagemHorizontal, "página com rolagem horizontal").toBeLessThanOrEqual(0);
    expect(m.botao.fonte).toMatch(/Atkinson/i);
    expect(m.botao.fundo).toMatch(/^rgba?\(/);
    expect(m.botao.fundo).not.toBe("rgba(0, 0, 0, 0)");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const inPhone = await page.evaluate(() => ({
      rolagem: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      largura: document.documentElement.clientWidth,
    }));
    expect(
      inPhone.rolagem,
      "em 390px a tela do caso não pode rolar para o lado",
    ).toBeLessThanOrEqual(0);
    await capture(page, "40-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    const text = (await page.getByTestId("case-chat").innerText()).toLowerCase();
    for (const prohibited of ["case_chat", "purpose", "llm_call", "undefined", "null", "error_code"])
      expect(text, `jargão "${prohibited}" visível no painel`).not.toContain(prohibited);

    expect(
      await page.getByRole("button", { name: "Send", exact: true }).count(),
      "o chat não pode criar um segundo botão Enviar",
    ).toBe(1);
    const firstTextarea = page.locator("textarea").first();
    await expect(firstTextarea).toHaveAttribute(
      "placeholder",
      /Escreva sua resposta para a IA/i,
    );

    await sair(page);
    await login(page, creds.users.agent!.email);
    const chatOfColleague = await openCase(page);
    await expect(
      chatOfColleague.getByText(brand),
      "a conversa do caso é da equipe — quem chega depois tem de ver o que já foi perguntado",
    ).toBeVisible({ timeout: WAIT });
    await expect(chatOfColleague.getByText("Team question").first()).toBeVisible();
    await capture(page, "50-colega-ve-a-pergunta");

    await setVisibility("own");
    await page.goto("/app/ai/cases");
    await expect(
      page.getByTestId("casos-sem-chave").or(page.getByText("No open cases")),
    ).toBeVisible({ timeout: WAIT });
    expect(
      await page.getByTestId("case-item").count(),
      "com visibility_mode='own' o agente que não é dono não pode ver o caso na fila",
    ).toBe(0);
    await capture(page, "60-agente-sem-visibilidade");

    await page.goto(`/app/ai/cases?caso=${creds.escalacao.case_id}`);
    await expect(page.getByTestId("case-chat")).toHaveCount(0, { timeout: WAIT });
    await expect(
      page.getByText(creds.escalacao.case_title),
      "o detalhe não pode entregar o caso que a fila escondeu",
    ).toHaveCount(0);
    await capture(page, "61-link-direto-nao-entrega");

    await sair(page);
    await login(page, creds.users.manager!.email);
    await openCase(page);
    await setVisibility(visibilityOriginal);
  });

  test("anonymized contact: the panel explains rather than offering the field", async ({ page }) => {
    test.setTimeout(240_000);
    const brand = Date.now();
    let contactId = "";
    let conversationId = "";

    try {
      const { data: session } = await admin
        .from("channel_sessions")
        .select("id")
        .eq("organization_id", creds.org_id)
        .limit(1)
        .single();

      const contact = await admin
        .from("contacts")
        .insert({
          organization_id: creds.org_id,
          display_name: `Contato Anonimizado E2E ${brand}`,
          name: `Contato Anonimizado E2E ${brand}`,
        })
        .select("id")
        .single();
      if (contact.error) throw new Error(`contato: ${contact.error.message}`);
      contactId = (contact.data as { id: string }).id;

      const conversation = await admin
        .from("conversations")
        .insert({
          organization_id: creds.org_id,
          contact_id: contactId,
          channel_session_id: (session as { id: string }).id,
          status: "ai_handling",
          assignee_kind: "ai",
          last_inbound_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (conversation.error) throw new Error(`conversa: ${conversation.error.message}`);
      conversationId = (conversation.data as { id: string }).id;

      const caseValue = await admin
        .from("agent_cases")
        .insert({
          organization_id: creds.org_id,
          conversation_id: conversationId,
          status: "awaiting_human",
          title: `Caso anonimizado ${brand}`,
          summary: "Cliente pediu algo fora da política.",
          blocker: "precisa de alguém com alçada",
          source: "agent",
        })
        .select("id")
        .single();
      if (caseValue.error) throw new Error(`caso: ${caseValue.error.message}`);

      const marked = await admin
        .from("contacts")
        .update({ is_anonymized: true, anonymized_at: new Date().toISOString() })
        .eq("id", contactId);
      if (marked.error) throw new Error(`anonimizar: ${marked.error.message}`);

      await login(page, creds.users.manager!.email);
      await page.goto("/app/ai/cases");
      const row = page.getByTestId("case-item").filter({ hasText: `Caso anonimizado ${brand}` });
      await expect(row).toHaveCount(1, { timeout: WAIT });
      await row.click();

      const chat = page.getByTestId("case-chat");
      await expect(chat).toBeVisible({ timeout: WAIT });
      await expect(
        chat.getByText(/contato foi anonimizado a pedido dele/i),
        "sem a frase, o campo some e ninguém descobre por quê",
      ).toBeVisible({ timeout: WAIT });
      expect(
        await chat.getByTestId("case-chat-campo").count(),
        "contato anonimizado não pode ter campo de pergunta",
      ).toBe(0);
      expect(
        await chat.getByTestId("case-chat-enviar").count(),
        "nem botão — um clique que sempre falha gasta o tempo de quem atende",
      ).toBe(0);
      const text = (await chat.innerText()).toLowerCase();
      for (const prohibited of ["is_anonymized", "lgpd_", "anonymized_at", "403"])
        expect(text, `jargão "${prohibited}" visível`).not.toContain(prohibited);
      await capture(page, "70-contato-anonimizado");
    } finally {
      if (conversationId) {
        await admin.from("agent_case_chat_messages").delete().eq("conversation_id", conversationId);
        await admin.from("agent_cases").delete().eq("conversation_id", conversationId);
        await admin.from("messages").delete().eq("conversation_id", conversationId);
        await admin.from("conversations").delete().eq("id", conversationId);
      }
      if (contactId) await admin.from("contacts").delete().eq("id", contactId);
    }
  });
});
