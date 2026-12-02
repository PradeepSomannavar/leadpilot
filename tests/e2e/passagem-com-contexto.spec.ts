import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "casos-vivos", "passagem");
const WAIT = 60_000;

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  passagem?: {
    conversation_id: string;
    contact_id: string;
    contact_name: string;
    motivo_frase: string;
    fala_do_cliente: string;
    tentativa: string;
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
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
      await page.waitForTimeout(1_500 * attempt);
    }
  }
  throw new Error(`login de ${email} falhou nas 4 tentativas — última: ${last}`);
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function returnEpisodeToStart(): Promise<void> {
  const scenario = creds.passagem;
  if (!scenario) return;
  await admin
    .from("passagens_de_atendimento")
    .update({ reconhecido_em: null, reconhecido_por: null })
    .eq("conversation_id", scenario.conversation_id);
  await admin
    .from("agent_inbox_items")
    .update({ status: "open", resolved_at: null })
    .eq("organization_id", creds.org_id)
    .eq("ref_kind", "conversation")
    .eq("ref_id", scenario.conversation_id)
    .eq("kind", "handoff");
  await admin
    .from("conversations")
    .update({ assigned_to_user_id: null, assignee_kind: "ai", status: "pending" })
    .eq("id", scenario.conversation_id);
}

test.describe("the transition to human arrives with context", () => {
  test.beforeAll(async () => {
    expect(
      creds.passagem,
      "falta o bloco `passagem` em .e2e-creds.json — rode " +
        "`pnpm exec tsx --env-file=.env.e2e scripts/seed-e2e-escalacao.ts`",
    ).toBeTruthy();
    await returnEpisodeToStart();
  });

  test.afterAll(returnEpisodeToStart);

  test("whoever takes over sees the reason, what the AI tried and what the customer said", async ({ page }) => {
    test.setTimeout(300_000);
    const scenario = creds.passagem!;

    await login(page, creds.users.agent!.email);

    await page.goto(`/app/inbox/${scenario.conversation_id}`);
    const card = page.getByTestId("cartao-passagem").first();
    await expect(
      card,
      "sem o cartão, quem assume começa do zero e o cliente repete tudo",
    ).toBeVisible({ timeout: WAIT });
    await expect(card).toHaveAttribute("data-passagem-estado", "aberta");
    await capture(page, "10-cartao-na-conversa");

    await expect(
      card.getByTestId("passagem-motivo"),
      "o motivo é a primeira pergunta de quem assume",
    ).toHaveText(scenario.motivo_frase);

    await expect(card.getByText("The client wants").first()).toBeVisible();
    await expect(
      card,
      "o cartão tem de dizer o que o cliente quer, na leitura da IA",
    ).toContainText("falar com uma pessoa sobre a troca do produto");

    const tentativas = card.getByTestId("passagem-tentativas");
    await expect(tentativas).toBeVisible();
    await expect(tentativas).toContainText(scenario.tentativa);
    expect(
      await tentativas.locator("li").count(),
      "a lista do que a IA tentou não pode nascer vazia",
    ).toBeGreaterThan(0);

    const citation = card.locator("blockquote");
    await expect(citation).toBeVisible();
    await expect(citation).toContainText(scenario.fala_do_cliente);
    const textOfCitation = (await citation.innerText()).trim();
    expect(
      textOfCitation.startsWith("“") && textOfCitation.endsWith("”"),
      "a palavra do cliente sai entre aspas para não se confundir com a conclusão da IA",
    ).toBe(true);

    const notice = card.getByTestId("passagem-aviso-ao-cliente");
    if ((await notice.count()) > 0) {
      await expect(notice).toContainText(/O cliente (já foi avisado|NÃO foi avisado)/);
    }

    const textOfCard = await card.innerText();
    for (const code of [
      "requested_human",
      "suspected_optout",
      "ferramenta_do_modelo",
      "motivo_codigo",
      "undefined",
      "null",
    ])
      expect(textOfCard, `código de banco "${code}" visível no cartão`).not.toContain(code);

    const measurement = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="cartao-passagem"]') as HTMLElement | null;
      const b = document.querySelector('[data-testid="passagem-assumir"]') as HTMLElement | null;
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return {
        cartao: { x: Math.round(r.x), largura: Math.round(r.width), altura: Math.round(r.height) },
        botao: b
          ? {
              visivel: b.offsetParent !== null,
              altura: Math.round(b.getBoundingClientRect().height),
              topo: Math.round(b.getBoundingClientRect().top),
              base: Math.round(b.getBoundingClientRect().bottom),
              fonte: getComputedStyle(b).fontFamily,
              fundo: getComputedStyle(b).backgroundColor,
            }
          : null,
        rolagemHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        janela: window.innerWidth,
        alturaDaJanela: window.innerHeight,
      };
    });
    expect(measurement, "o cartão tem de estar no DOM").not.toBeNull();
    const m = measurement!;
    expect(m.cartao.altura, "um cartão de 0px de altura está montado e invisível").toBeGreaterThan(
      40,
    );
    expect(m.cartao.x).toBeGreaterThanOrEqual(0);
    expect(m.cartao.x + m.cartao.largura).toBeLessThanOrEqual(m.janela);
    expect(m.rolagemHorizontal, "a conversa não pode rolar para o lado").toBeLessThanOrEqual(0);
    expect(m.botao, "a passagem aberta tem de oferecer o gesto de assumir").not.toBeNull();
    expect(m.botao!.visivel).toBe(true);
    expect(m.botao!.altura).toBeGreaterThanOrEqual(28);
    expect(m.botao!.fonte).toMatch(/Atkinson/i);
    expect(
      m.botao!.topo,
      `"Assumir e responder" acima da janela (topo=${m.botao!.topo})`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      m.botao!.base,
      `"Assumir e responder" abaixo da dobra (base=${m.botao!.base}, janela=${m.alturaDaJanela})`,
    ).toBeLessThanOrEqual(m.alturaDaJanela);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const inPhone = await page.evaluate(() => ({
      rolagem: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cartaoLargura: Math.round(
        (
          document.querySelector('[data-testid="cartao-passagem"]') as HTMLElement
        ).getBoundingClientRect().width,
      ),
      janela: document.documentElement.clientWidth,
    }));
    expect(inPhone.rolagem, "em 390px a conversa não pode rolar para o lado").toBeLessThanOrEqual(
      0,
    );
    expect(inPhone.cartaoLargura).toBeLessThanOrEqual(inPhone.janela);
    await capture(page, "20-cartao-no-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    await page.goto("/app/ai/inbox");
    const open = page
      .locator(`a[href*="/app/inbox/${scenario.conversation_id}"]`)
      .filter({ hasText: "Open conversation" });
    await expect(
      open,
      "a passagem tem de virar aviso na Central, apontando para ESTA conversa — senão ninguém descobre que há alguém esperando",
    ).toBeVisible({ timeout: WAIT });
    const rowOfNotice = page
      .locator("li, article, div")
      .filter({ hasText: "The assistant handed a conversation off to a human" })
      .filter({ has: open })
      .last();
    await expect(rowOfNotice).toBeVisible({ timeout: WAIT });
    const bodyOfCentral = await page.locator("main").innerText();
    expect(
      bodyOfCentral,
      "o aviso da Central não pode duplicar a fala do cliente — ele remete ao cartão",
    ).not.toContain(scenario.fala_do_cliente);
    await capture(page, "30-central-aponta-para-a-conversa");

    await open.click();
    await page.waitForURL(new RegExp(`/app/inbox/${scenario.conversation_id}`), { timeout: WAIT });
    const cardOfNew = page.getByTestId("cartao-passagem").first();
    await expect(cardOfNew).toBeVisible({ timeout: WAIT });
    await cardOfNew.getByTestId("passagem-assumir").click();

    await expect(
      cardOfNew,
      "depois de assumir, o cartão deixa de convidar — ele vira história",
    ).toHaveAttribute("data-passagem-estado", "reconhecida", { timeout: WAIT });
    await expect(cardOfNew.getByTestId("passagem-assumir")).toHaveCount(0);
    await expect(cardOfNew.getByText(/Assumida por|Alguém da equipe já assumiu/)).toBeVisible();
    await capture(page, "40-cartao-reconhecido");

    await expect
      .poll(
        async () => {
          const { count } = await admin
            .from("agent_inbox_items")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", creds.org_id)
            .eq("ref_kind", "conversation")
            .eq("ref_id", scenario.conversation_id)
            .eq("status", "open");
          return count ?? -1;
        },
        {
          timeout: 30_000,
          message: "assumir a conversa tem de fechar o aviso — senão a Central acumula fantasma",
        },
      )
      .toBe(0);

    await page.goto("/app/ai/inbox");
    await expect(
      page.getByRole("link", { name: "Open conversation" }).filter({
        has: page.locator(`[href*="${scenario.conversation_id}"]`),
      }),
    ).toHaveCount(0, { timeout: WAIT });
    await capture(page, "50-central-sem-o-aviso");
  });
});
