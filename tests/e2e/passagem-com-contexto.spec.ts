import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence", "casos-vivos", "passagem");
const ESPERA = 60_000;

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

/** Ver o comentário do helper homônimo em `conversa-do-caso.spec.ts`. */
async function login(page: Page, email: string): Promise<void> {
  let ultimo = "";
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    await page.goto("/login");
    await expect(page.locator("#email")).toBeVisible({ timeout: ESPERA });
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    try {
      await page.waitForURL(/\/app(\/|$)/, { timeout: 25_000 });
      return;
    } catch (erro) {
      ultimo = erro instanceof Error ? erro.message : String(erro);
      await page.waitForTimeout(1_500 * tentativa);
    }
  }
  throw new Error(`login de ${email} falhou nas 4 tentativas — última: ${ultimo}`);
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

async function devolverEpisodioAoInicio(): Promise<void> {
  const cenario = creds.passagem;
  if (!cenario) return;
  await admin
    .from("passagens_de_atendimento")
    .update({ reconhecido_em: null, reconhecido_por: null })
    .eq("conversation_id", cenario.conversation_id);
  await admin
    .from("agent_inbox_items")
    .update({ status: "open", resolved_at: null })
    .eq("organization_id", creds.org_id)
    .eq("ref_kind", "conversation")
    .eq("ref_id", cenario.conversation_id)
    .eq("kind", "handoff");
  await admin
    .from("conversations")
    .update({ assigned_to_user_id: null, assignee_kind: "ai", status: "pending" })
    .eq("id", cenario.conversation_id);
}

test.describe("a passagem para humano chega com contexto", () => {
  test.beforeAll(async () => {
    // Precondição DECLARADA, não deduzida do vermelho: sem o bloco do seed a
    // spec falharia em `getByTestId` com uma mensagem que não diz o que fazer.
    expect(
      creds.passagem,
      "falta o bloco `passagem` em .e2e-creds.json — rode " +
        "`pnpm exec tsx --env-file=.env.e2e scripts/seed-e2e-escalacao.ts`",
    ).toBeTruthy();
    await devolverEpisodioAoInicio();
  });

  test.afterAll(devolverEpisodioAoInicio);

  test("quem assume vê o motivo, o que a IA tentou e o que o cliente disse", async ({ page }) => {
    test.setTimeout(300_000);
    const cenario = creds.passagem!;

    await login(page, creds.users.agent!.email);

    // ─── 1. o cartão, dentro do fio da conversa ───────────────────────────
    await page.goto(`/app/inbox/${cenario.conversation_id}`);
    const cartao = page.getByTestId("cartao-passagem").first();
    await expect(
      cartao,
      "sem o cartão, quem assume começa do zero e o cliente repete tudo",
    ).toBeVisible({ timeout: ESPERA });
    await expect(cartao).toHaveAttribute("data-passagem-estado", "aberta");
    await captura(page, "10-cartao-na-conversa");

    // ─── 2. as quatro respostas ───────────────────────────────────────────
    await expect(
      cartao.getByTestId("passagem-motivo"),
      "o motivo é a primeira pergunta de quem assume",
    ).toHaveText(cenario.motivo_frase);

    await expect(cartao.getByText("The client wants").first()).toBeVisible();
    await expect(
      cartao,
      "o cartão tem de dizer o que o cliente quer, na leitura da IA",
    ).toContainText("falar com uma pessoa sobre a troca do produto");

    const tentativas = cartao.getByTestId("passagem-tentativas");
    await expect(tentativas).toBeVisible();
    await expect(tentativas).toContainText(cenario.tentativa);
    expect(
      await tentativas.locator("li").count(),
      "a lista do que a IA tentou não pode nascer vazia",
    ).toBeGreaterThan(0);

    // A fala do cliente, LITERAL e entre aspas — citação, nunca conclusão.
    const citacao = cartao.locator("blockquote");
    await expect(citacao).toBeVisible();
    await expect(citacao).toContainText(cenario.fala_do_cliente);
    const textoDaCitacao = (await citacao.innerText()).trim();
    expect(
      textoDaCitacao.startsWith("“") && textoDaCitacao.endsWith("”"),
      "a palavra do cliente sai entre aspas para não se confundir com a conclusão da IA",
    ).toBe(true);

    const aviso = cartao.getByTestId("passagem-aviso-ao-cliente");
    if ((await aviso.count()) > 0) {
      await expect(aviso).toContainText(/O cliente (já foi avisado|NÃO foi avisado)/);
    }

    // ─── 3. vocabulário de banco não chega à tela ─────────────────────────
    const textoDoCartao = await cartao.innerText();
    for (const codigo of [
      "requested_human",
      "suspected_optout",
      "ferramenta_do_modelo",
      "motivo_codigo",
      "undefined",
      "null",
    ])
      expect(textoDoCartao, `código de banco "${codigo}" visível no cartão`).not.toContain(codigo);

    // ─── 4. MEDIDA POR FERRAMENTA ─────────────────────────────────────────
    const medida = await page.evaluate(() => {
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
    expect(medida, "o cartão tem de estar no DOM").not.toBeNull();
    const m = medida!;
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

    // Em largura de telefone o cartão continua inteiro e sem rolagem lateral.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const noTelefone = await page.evaluate(() => ({
      rolagem: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cartaoLargura: Math.round(
        (
          document.querySelector('[data-testid="cartao-passagem"]') as HTMLElement
        ).getBoundingClientRect().width,
      ),
      janela: document.documentElement.clientWidth,
    }));
    expect(noTelefone.rolagem, "em 390px a conversa não pode rolar para o lado").toBeLessThanOrEqual(
      0,
    );
    expect(noTelefone.cartaoLargura).toBeLessThanOrEqual(noTelefone.janela);
    await captura(page, "20-cartao-no-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    // ─── 5. a Central aponta para a conversa ──────────────────────────────
    await page.goto("/app/ai/inbox");
    const abrir = page
      .locator(`a[href*="/app/inbox/${cenario.conversation_id}"]`)
      .filter({ hasText: "Open conversation" });
    await expect(
      abrir,
      "a passagem tem de virar aviso na Central, apontando para ESTA conversa — senão ninguém descobre que há alguém esperando",
    ).toBeVisible({ timeout: ESPERA });
    const linhaDoAviso = page
      .locator("li, article, div")
      .filter({ hasText: "The assistant handed a conversation off to a human" })
      .filter({ has: abrir })
      .last();
    await expect(linhaDoAviso).toBeVisible({ timeout: ESPERA });
    // O corpo do aviso REMETE, não repete: o briefing mora no cartão.
    const corpoDaCentral = await page.locator("main").innerText();
    expect(
      corpoDaCentral,
      "o aviso da Central não pode duplicar a fala do cliente — ele remete ao cartão",
    ).not.toContain(cenario.fala_do_cliente);
    await captura(page, "30-central-aponta-para-a-conversa");

    // ─── 6. assumir muda o estado, e o aviso sai dos abertos ──────────────
    await abrir.click();
    await page.waitForURL(new RegExp(`/app/inbox/${cenario.conversation_id}`), { timeout: ESPERA });
    const cartaoDeNovo = page.getByTestId("cartao-passagem").first();
    await expect(cartaoDeNovo).toBeVisible({ timeout: ESPERA });
    await cartaoDeNovo.getByTestId("passagem-assumir").click();

    await expect(
      cartaoDeNovo,
      "depois de assumir, o cartão deixa de convidar — ele vira história",
    ).toHaveAttribute("data-passagem-estado", "reconhecida", { timeout: ESPERA });
    await expect(cartaoDeNovo.getByTestId("passagem-assumir")).toHaveCount(0);
    await expect(cartaoDeNovo.getByText(/Assumida por|Alguém da equipe já assumiu/)).toBeVisible();
    await captura(page, "40-cartao-reconhecido");

    // A prova do gatilho: reconhecer a passagem fecha o aviso da Central
    // sozinho, sem ninguém apertar "resolver".
    await expect
      .poll(
        async () => {
          const { count } = await admin
            .from("agent_inbox_items")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", creds.org_id)
            .eq("ref_kind", "conversation")
            .eq("ref_id", cenario.conversation_id)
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
        has: page.locator(`[href*="${cenario.conversation_id}"]`),
      }),
    ).toHaveCount(0, { timeout: ESPERA });
    await captura(page, "50-central-sem-o-aviso");
  });
});
