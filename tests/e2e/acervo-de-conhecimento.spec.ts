import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, expect, test, type BrowserContext, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";

const APP_URL = process.env.E2E_BASE_URL ?? "http://localhost:3011";
const SEGREDO_CRON = process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo";
const CHAVE_OPENAI = process.env.OPENAI_API_KEY_E2E ?? "";

const NOME_FAQ = `E2E FAQ ${Date.now()}`;
const NOME_DOC = `E2E Documento ${Date.now()}`;

const CONTEUDO_FAQ = [
  "## Pergunta: Qual o prazo de entrega para Belo Horizonte?",
  "## Resposta: De 2 a 3 dias úteis após a confirmação do pagamento.",
  "",
  "## Pergunta: Vocês aceitam Pix?",
  "## Resposta: Sim, com 5% de desconto no valor total.",
].join("\n");

const CONTEUDO_DOC = [
  "# Política de troca",
  "",
  "Aceitamos troca em até 30 dias corridos a partir da entrega, com o produto",
  "sem uso e na embalagem original. O frete da devolução é por nossa conta",
  "quando o defeito for de fábrica.",
].join("\n");

interface CredsAcervo {
  acervo?: { agente_a: string; agente_b: string };
}

let creds: CredsE2E = lerCreds();

let contexto: BrowserContext;
let page: Page;

function agentes(): { a: string; b: string } {
  const p = path.join(process.cwd(), ".e2e-creds.json");
  const atual = JSON.parse(fs.readFileSync(p, "utf8")) as CredsAcervo;
  if (!atual.acervo) {
    throw new Error("rode `npx tsx scripts/seed-e2e-acervo.ts` antes desta spec");
  }
  return { a: atual.acervo.agente_a, b: atual.acervo.agente_b };
}

async function drenar(page: Page): Promise<void> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${SEGREDO_CRON}` },
  });
  expect(r.status(), "o dreno tem que responder 200").toBe(200);
  const resumo = ((await r.json()) as { data: { failed: number; dead: number } }).data;
  expect(resumo.failed + resumo.dead, "nenhum handler pode ter falhado no dreno").toBe(0);
}

/** Cadastra a chave da OpenAI pela própria tela de conhecimento. */
async function cadastrarChavePelaTela(page: Page): Promise<void> {
  await page.getByTestId("conhecimento-cadastrar-chave").click();
  await page.getByTestId("conhecimento-chave-input").fill(CHAVE_OPENAI);
  await page.getByTestId("conhecimento-chave-salvar").click();
  // A validação com o provedor é assíncrona: a tela só pode prometer indexação
  // depois que ela volta.
  await expect(page.getByTestId("conhecimento-chave-ok")).toBeVisible({ timeout: 30_000 });
}

test.describe("acervo de conhecimento", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  test.beforeAll(async ({ browser }) => {
    contexto = await browser.newContext();
    // Contexto próprio escapa da espera pela revelação das fixtures (#1374):
    // sem isto, o `goto` volta antes de a caixa `S:0` sumir e o test id aparece 2x.
    contexto.on("page", esperarARevelacaoNasCargas);
    page = await contexto.newPage();
    // O helper re-semeia quando o fator TOTP foi rotacionado por outra frente
    // no mesmo Supabase local — sem isso, "MFA falhou" acusa a tela de MFA.
    creds = (await loginComoAdmin(page, creds)) as CredsE2E;
  });

  test.afterAll(async () => {
    await contexto?.close();
  });

  test("sem chave de embedding, a tela DIZ — e oferece o conserto ali mesmo", async () => {
    await page.goto("/app/ai/knowledge/sources");

    // Um dos dois tem de estar na tela; qual, depende de a organização já ter
    // chave. Afirmar só o negativo passaria com a tela em branco.
    const semChave = page.getByTestId("conhecimento-sem-chave");
    const comChave = page.getByTestId("conhecimento-chave-ok");
    await expect(semChave.or(comChave)).toBeVisible();

    if (await semChave.isVisible()) {
      // O aviso não é um beco: o conserto abre na própria tela.
      await page.getByTestId("conhecimento-cadastrar-chave").click();
      await expect(page.getByTestId("conhecimento-chave-input")).toBeVisible();
      await page.getByTestId("conhecimento-provedor-openrouter").check();
      await expect(page.getByTestId("conhecimento-chave-input")).toHaveAttribute("placeholder", "sk-or-…");
    }
  });

  test("cadastrar material sem chave: ele fica ESPERANDO, e a tela não mente", async () => {
    await page.goto("/app/ai/knowledge/sources");

    const semChaveLoc = page.getByTestId("conhecimento-sem-chave");
    await expect(
      semChaveLoc.or(page.getByTestId("conhecimento-chave-ok")).or(
        page.getByTestId("conhecimento-chave-conferindo"),
      ),
    ).toBeVisible({ timeout: 30_000 });

    const semChave = await semChaveLoc.isVisible();
    test.skip(
      !semChave,
      "esta organização já tem chave de embedding — o estado 'esperando' não é alcançável aqui",
    );

    await page.getByTestId("acervo-adicionar").click();
    // O diálogo AVISA antes de aceitar: descobrir depois de subir é a pior ordem.
    await expect(page.getByTestId("material-aviso-sem-chave")).toBeVisible();

    await page.getByTestId("material-nome").fill(`${NOME_FAQ} espera`);
    await page.getByTestId("material-conteudo").fill(CONTEUDO_FAQ);
    await page.getByTestId("material-criar").click();

    await expect(page.getByText(`${NOME_FAQ} espera`)).toBeVisible({ timeout: 15_000 });

    await drenar(page);
    await page.reload();

    // "Esperando a chave" e "Ainda não preparado" são estados DIFERENTES, e a
    // diferença é a única coisa acionável: um pede uma ação, o outro é espera.
    await expect(page.getByText("Waiting for the key").first()).toBeVisible({ timeout: 20_000 });
  });

  test("com a chave cadastrada pela tela, perguntas e respostas viram trecho buscável", async () => {
    test.skip(
      CHAVE_OPENAI.length === 0,
      "OPENAI_API_KEY_E2E ausente: embedding com dublê provaria a chamada, não o material buscável",
    );

    await page.goto("/app/ai/knowledge/sources");

    if (await page.getByTestId("conhecimento-sem-chave").isVisible()) {
      await cadastrarChavePelaTela(page);
    }

    await page.getByTestId("acervo-adicionar").click();
    await page.getByTestId("material-nome").fill(NOME_FAQ);
    await page.getByTestId("material-conteudo").fill(CONTEUDO_FAQ);
    await page.getByTestId("material-criar").click();

    // Ver o material na lista é a prova de que o POST terminou — e só depois
    // dele o evento existe para o dreno pegar.
    await expect(page.getByText(NOME_FAQ, { exact: true })).toBeVisible({ timeout: 15_000 });

    await drenar(page);
    await page.reload();

    const cartao = page.locator('[data-testid^="material-"]').filter({ hasText: NOME_FAQ }).first();
    await expect(cartao.getByText("The agent already knows")).toBeVisible({ timeout: 30_000 });

    // A contagem não basta: o que a pessoa precisa é ver o QUE ele leu.
    await cartao.getByRole("button", { name: "See what it learned" }).click();
    await expect(page.getByTestId("material-trechos-lista")).toContainText("2 a 3 dias úteis");
  });

  test("documento enviado como arquivo também vira trecho — não só pergunta e resposta", async () => {
    test.skip(CHAVE_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    await page.goto("/app/ai/knowledge/sources");

    await page.getByTestId("acervo-adicionar").click();
    await page.getByTestId("material-tipo-documento").click();
    await page.getByTestId("material-nome").fill(NOME_DOC);
    await page.getByTestId("material-arquivo").setInputFiles({
      name: "politica-de-troca.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(CONTEUDO_DOC, "utf8"),
    });
    await page.getByTestId("material-criar").click();

    await expect(page.getByText(NOME_DOC, { exact: true })).toBeVisible({ timeout: 20_000 });

    await drenar(page);
    await page.reload();

    const cartao = page.locator('[data-testid^="material-"]').filter({ hasText: NOME_DOC }).first();
    await expect(cartao.getByText("The agent already knows")).toBeVisible({ timeout: 30_000 });

    await cartao.getByRole("button", { name: "See what it learned" }).click();
    await expect(page.getByTestId("material-trechos-lista")).toContainText("30 dias corridos");
  });

  test("o assistente ESCOLHE o que lê, e a escolha é dele — não do primeiro da organização", async () => {
    test.skip(CHAVE_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    const { a, b } = agentes();


    // O assistente B (que NÃO é o primeiro da organização) marca a FAQ.
    await page.goto(`/app/ai/agents/${b}`);
    const secao = page.getByTestId("agente-bases");
    await expect(secao).toBeVisible();

    const linha = secao.locator("div").filter({ hasText: NOME_FAQ }).first();
    await linha.getByRole("checkbox").check();
    await page.getByRole("button", { name: /Salvar/ }).first().click();
    await expect(page.getByText(/rascunho|salv/i).first()).toBeVisible({ timeout: 15_000 });

    await page.goto(`/app/ai/agents/${a}`);
    await expect(page.getByTestId("agente-bases")).toBeVisible();
    const marcadosEmA = await page
      .getByTestId("agente-bases")
      .getByRole("checkbox")
      .evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).checked).length);
    expect(marcadosEmA, "o assistente A não deveria ter herdado a marcação do B").toBe(0);
  });

  test("acervo que nenhum assistente lê é DITO — dinheiro gasto sem efeito era invisível", async () => {
    test.skip(CHAVE_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    await page.goto("/app/ai/knowledge/sources");

    const cartaoDoc = page
      .locator('[data-testid^="material-"]')
      .filter({ hasText: NOME_DOC })
      .first();
    await expect(cartaoDoc.getByText("no assistant yet")).toBeVisible();
  });
});
