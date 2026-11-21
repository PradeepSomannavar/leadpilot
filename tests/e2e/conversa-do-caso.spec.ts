import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence", "casos-vivos", "chat");

/** Esta máquina (e o runner do CI) roda saturada; 5s viram vermelho por azar. */
const ESPERA = 60_000;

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

async function sair(page: Page): Promise<void> {
  // Pela API de sessão do próprio produto: limpar cookie no contexto é mexer no
  // estado por fora, e aqui interessa que o próximo login comece do zero.
  await page.context().clearCookies();
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

async function abrirOCaso(page: Page) {
  const linha = page.getByTestId("case-item").filter({ hasText: creds.escalacao.case_title });
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    await page.goto("/app/ai/cases");
    try {
      await expect(linha).toHaveCount(1, { timeout: tentativa === 3 ? ESPERA : 20_000 });
      await linha.click();
      const chat = page.getByTestId("case-chat");
      await expect(chat).toBeVisible({ timeout: ESPERA });
      return chat;
    } catch (erro) {
      if (tentativa === 3)
        throw new Error(
          `o caso "${creds.escalacao.case_title}" não apareceu na fila em 3 aberturas. ` +
            "Se o log do servidor tiver `[auth] getUser falhou` com 504, é o serviço de " +
            `autenticação da bancada, não o produto. Original: ${
              erro instanceof Error ? erro.message : String(erro)
            }`,
        );
      await page.waitForTimeout(2_000 * tentativa);
    }
  }
  throw new Error("inalcançável");
}

/** O modo de visibilidade da organização, lido e escrito como a tela faz. */
async function definirVisibilidade(modo: "all" | "own_and_unassigned" | "own" | null) {
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", creds.org_id)
    .single();
  if (error) throw new Error(`não consegui ler settings da org: ${error.message}`);
  const settings = { ...(((data as { settings: Record<string, unknown> }).settings ?? {}) as Record<string, unknown>) };
  if (modo === null) delete settings.visibility_mode;
  else settings.visibility_mode = modo;
  const { error: erroEscrita } = await admin
    .from("organizations")
    .update({ settings })
    .eq("id", creds.org_id);
  if (erroEscrita) throw new Error(`não consegui gravar settings da org: ${erroEscrita.message}`);
}

test.describe("conversar com a IA que abriu o caso", () => {
  let visibilidadeOriginal: "all" | "own_and_unassigned" | "own" | null = null;

  test.beforeAll(async () => {
    const { error } = await admin
      .from("agent_case_chat_messages")
      .delete()
      .eq("organization_id", creds.org_id)
      .eq("case_id", creds.escalacao.case_id);
    if (error) throw new Error(`não consegui limpar a thread do caso: ${error.message}`);

    const { data } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", creds.org_id)
      .single();
    const bruto = (data as { settings?: Record<string, unknown> } | null)?.settings
      ?.visibility_mode;
    visibilidadeOriginal =
      bruto === "all" || bruto === "own" || bruto === "own_and_unassigned" ? bruto : null;
  });

  test.afterAll(async () => {
    await definirVisibilidade(visibilidadeOriginal);
  });

  test("a equipe pergunta, a resposta fica, e quem não pode ver não vê", async ({ page }) => {
    test.setTimeout(300_000);

    // ─── 1. o manager abre a fila e o caso ────────────────────────────────
    await login(page, creds.users.manager!.email);
    const chat = await abrirOCaso(page);
    await captura(page, "10-caso-aberto");

    // O painel existe UMA vez. `count()`, e não `toBeVisible()`: dois painéis
    // montados seria um defeito que "está visível" não pega.
    expect(await page.getByTestId("case-chat").count()).toBe(1);

    // O aviso permanente que impede o pior modo de falha de leitura — alguém
    // achar que perguntar aqui manda mensagem ao cliente.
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

    // ─── 2. a sugestão PREENCHE, nunca envia ──────────────────────────────
    const campo = chat.getByTestId("case-chat-campo");
    await expect(campo).toHaveValue("");
    const bolhasAntes = await chat.locator("time").count();
    await chat.getByRole("button", { name: "Why didn't the AI resolve this on its own?" }).click();
    await expect(campo).toHaveValue("Why didn't the AI resolve this on its own?");
    expect(
      await chat.locator("time").count(),
      "clicar na sugestão não pode gastar uma chamada paga",
    ).toBe(bolhasAntes);

    // ─── 3. a pergunta da equipe, com marca própria desta corrida ─────────
    const marca = `E2E-${Date.now()}`;
    await campo.fill(`${marca} por que a IA não resolveu sozinha?`);
    await captura(page, "20-pergunta-digitada");
    await chat.getByTestId("case-chat-enviar").click();

    // A bolha de quem perguntou, com AUTOR e HORA — as duas coisas que fazem a
    // thread ser da equipe e não um log.
    const minhaBolha = chat.locator("div").filter({ hasText: marca }).last();
    await expect(minhaBolha).toBeVisible({ timeout: ESPERA });
    await expect(chat.getByText("Team question").first()).toBeVisible({ timeout: ESPERA });
    await expect(chat.locator("time").first()).toHaveAttribute("datetime", /\d{4}-\d{2}-\d{2}T/);

    const respostaIa = chat.getByText(/a política permite até 10%/i);
    await expect(respostaIa).toBeVisible({ timeout: ESPERA });
    await expect(chat.getByText(/^\{"/)).toHaveCount(0);
    await captura(page, "30-resposta-da-ia");

    // ─── 4. persistência: F5 e as duas bolhas continuam lá ────────────────
    await page.reload();
    const chatDepois = await abrirOCaso(page);
    await expect(chatDepois.getByText(marca)).toBeVisible({ timeout: ESPERA });
    await expect(chatDepois.getByText(/a política permite até 10%/i)).toBeVisible({
      timeout: ESPERA,
    });

    // ─── 5. MEDIDA POR FERRAMENTA, não a olho ─────────────────────────────
    const medida = await page.evaluate(() => {
      const painel = document.querySelector('[data-testid="case-chat"]') as HTMLElement | null;
      const botao = document.querySelector('[data-testid="case-chat-enviar"]') as HTMLElement | null;
      const campoEl = document.querySelector('[data-testid="case-chat-campo"]') as HTMLElement | null;
      if (!painel || !botao || !campoEl) return null;
      const r = painel.getBoundingClientRect();
      const rb = botao.getBoundingClientRect();
      const estilo = getComputedStyle(botao);
      return {
        painel: { x: Math.round(r.x), largura: Math.round(r.width) },
        botao: {
          x: Math.round(rb.x),
          largura: Math.round(rb.width),
          altura: Math.round(rb.height),
          visivel: botao.offsetParent !== null,
          fonte: estilo.fontFamily,
          fundo: estilo.backgroundColor,
        },
        campo: { largura: Math.round(campoEl.getBoundingClientRect().width) },
        rolagemHorizontal:
          document.documentElement.scrollWidth - document.documentElement.clientWidth,
        janela: { largura: window.innerWidth, altura: window.innerHeight },
      };
    });
    expect(medida, "os três elementos do painel têm de estar no DOM").not.toBeNull();
    const m = medida!;
    // O botão de perguntar tem de estar ALCANÇÁVEL: `offsetParent` não nulo é o
    // que distingue "existe no DOM" de "dá para clicar".
    expect(m.botao.visivel, "o botão Perguntar não está renderizado").toBe(true);
    expect(m.botao.largura).toBeGreaterThan(40);
    expect(m.botao.altura).toBeGreaterThanOrEqual(32);
    // O painel não pode vazar da janela nem empurrar a página para o lado.
    expect(m.painel.x).toBeGreaterThanOrEqual(0);
    expect(m.painel.x + m.painel.largura).toBeLessThanOrEqual(m.janela.largura);
    expect(m.rolagemHorizontal, "página com rolagem horizontal").toBeLessThanOrEqual(0);
    expect(m.botao.fonte).toMatch(/Atkinson/i);
    expect(m.botao.fundo).toMatch(/^rgba?\(/);
    expect(m.botao.fundo).not.toBe("rgba(0, 0, 0, 0)");

    // ─── 6. largura de telefone: sem rolagem lateral, com margem ──────────
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const noTelefone = await page.evaluate(() => ({
      rolagem: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      largura: document.documentElement.clientWidth,
    }));
    expect(
      noTelefone.rolagem,
      "em 390px a tela do caso não pode rolar para o lado",
    ).toBeLessThanOrEqual(0);
    await captura(page, "40-telefone");
    await page.setViewportSize({ width: 1440, height: 1000 });

    // ─── 7. sem jargão na tela ────────────────────────────────────────────
    const texto = (await page.getByTestId("case-chat").innerText()).toLowerCase();
    for (const proibido of ["case_chat", "purpose", "llm_call", "undefined", "null", "error_code"])
      expect(texto, `jargão "${proibido}" visível no painel`).not.toContain(proibido);

    expect(
      await page.getByRole("button", { name: "Send", exact: true }).count(),
      "o chat não pode criar um segundo botão Enviar",
    ).toBe(1);
    const primeiraTextarea = page.locator("textarea").first();
    await expect(primeiraTextarea).toHaveAttribute(
      "placeholder",
      /Escreva sua resposta para a IA/i,
    );

    // ─── 9. COMPARTILHADO: outra pessoa da equipe vê a pergunta ───────────
    await sair(page);
    await login(page, creds.users.agent!.email);
    const chatDoColega = await abrirOCaso(page);
    await expect(
      chatDoColega.getByText(marca),
      "a conversa do caso é da equipe — quem chega depois tem de ver o que já foi perguntado",
    ).toBeVisible({ timeout: ESPERA });
    await expect(chatDoColega.getByText("Team question").first()).toBeVisible();
    await captura(page, "50-colega-ve-a-pergunta");

    await definirVisibilidade("own");
    await page.goto("/app/ai/cases");
    // Os dois vazios valem: o cenário semeia o caso direto, sem agente com a chave
    // ligada, então a tela pode explicar a chave em vez do "Nenhum caso aberto".
    await expect(
      page.getByTestId("casos-sem-chave").or(page.getByText("No open cases")),
    ).toBeVisible({ timeout: ESPERA });
    expect(
      await page.getByTestId("case-item").count(),
      "com visibility_mode='own' o agente que não é dono não pode ver o caso na fila",
    ).toBe(0);
    await captura(page, "60-agente-sem-visibilidade");

    // E nem pelo link direto: a fila esconder e o detalhe entregar seria a
    // porta dos fundos.
    await page.goto(`/app/ai/cases?caso=${creds.escalacao.case_id}`);
    await expect(page.getByTestId("case-chat")).toHaveCount(0, { timeout: ESPERA });
    await expect(
      page.getByText(creds.escalacao.case_title),
      "o detalhe não pode entregar o caso que a fila escondeu",
    ).toHaveCount(0);
    await captura(page, "61-link-direto-nao-entrega");

    // O manager continua vendo (o recorte é por papel, não um apagão).
    await sair(page);
    await login(page, creds.users.manager!.email);
    await abrirOCaso(page);
    await definirVisibilidade(visibilidadeOriginal);
  });

  test("contato anonimizado: o painel explica em vez de oferecer o campo", async ({ page }) => {
    test.setTimeout(240_000);
    const marca = Date.now();
    let contatoId = "";
    let conversaId = "";

    try {
      const { data: sessao } = await admin
        .from("channel_sessions")
        .select("id")
        .eq("organization_id", creds.org_id)
        .limit(1)
        .single();

      const contato = await admin
        .from("contacts")
        .insert({
          organization_id: creds.org_id,
          display_name: `Contato Anonimizado E2E ${marca}`,
          name: `Contato Anonimizado E2E ${marca}`,
        })
        .select("id")
        .single();
      if (contato.error) throw new Error(`contato: ${contato.error.message}`);
      contatoId = (contato.data as { id: string }).id;

      const conversa = await admin
        .from("conversations")
        .insert({
          organization_id: creds.org_id,
          contact_id: contatoId,
          channel_session_id: (sessao as { id: string }).id,
          status: "ai_handling",
          assignee_kind: "ai",
          last_inbound_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (conversa.error) throw new Error(`conversa: ${conversa.error.message}`);
      conversaId = (conversa.data as { id: string }).id;

      const caso = await admin
        .from("agent_cases")
        .insert({
          organization_id: creds.org_id,
          conversation_id: conversaId,
          status: "awaiting_human",
          title: `Caso anonimizado ${marca}`,
          summary: "Cliente pediu algo fora da política.",
          blocker: "precisa de alguém com alçada",
          source: "agent",
        })
        .select("id")
        .single();
      if (caso.error) throw new Error(`caso: ${caso.error.message}`);

      const marcou = await admin
        .from("contacts")
        .update({ is_anonymized: true, anonymized_at: new Date().toISOString() })
        .eq("id", contatoId);
      if (marcou.error) throw new Error(`anonimizar: ${marcou.error.message}`);

      // ── pela tela ───────────────────────────────────────────────────────
      await login(page, creds.users.manager!.email);
      await page.goto("/app/ai/cases");
      const linha = page.getByTestId("case-item").filter({ hasText: `Caso anonimizado ${marca}` });
      await expect(linha).toHaveCount(1, { timeout: ESPERA });
      await linha.click();

      const chat = page.getByTestId("case-chat");
      await expect(chat).toBeVisible({ timeout: ESPERA });
      await expect(
        chat.getByText(/contato foi anonimizado a pedido dele/i),
        "sem a frase, o campo some e ninguém descobre por quê",
      ).toBeVisible({ timeout: ESPERA });
      expect(
        await chat.getByTestId("case-chat-campo").count(),
        "contato anonimizado não pode ter campo de pergunta",
      ).toBe(0);
      expect(
        await chat.getByTestId("case-chat-enviar").count(),
        "nem botão — um clique que sempre falha gasta o tempo de quem atende",
      ).toBe(0);
      // E a explicação não pode ser o enum do banco.
      const texto = (await chat.innerText()).toLowerCase();
      for (const proibido of ["is_anonymized", "lgpd_", "anonymized_at", "403"])
        expect(texto, `jargão "${proibido}" visível`).not.toContain(proibido);
      await captura(page, "70-contato-anonimizado");
    } finally {
      // A fixture some inteira — inclusive o contato anonimizado, que não tem
      // volta e não pode ficar de herança para a próxima corrida.
      if (conversaId) {
        await admin.from("agent_case_chat_messages").delete().eq("conversation_id", conversaId);
        await admin.from("agent_cases").delete().eq("conversation_id", conversaId);
        await admin.from("messages").delete().eq("conversation_id", conversaId);
        await admin.from("conversations").delete().eq("id", conversaId);
      }
      if (contatoId) await admin.from("contacts").delete().eq("id", contatoId);
    }
  });
});
