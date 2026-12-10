import * as fs from "node:fs";
import * as path from "node:path";

import { waitForRevealOnLoads, expect, test, type BrowserContext, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

const APP_URL = process.env.E2E_BASE_URL ?? "http://localhost:3011";
const SECRET_CRON = process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo";
const KEY_OPENAI = process.env.OPENAI_API_KEY_E2E ?? "";

const NAME_FAQ = `E2E FAQ ${Date.now()}`;
const NAME_DOC = `E2E Documento ${Date.now()}`;

const CONTENT_FAQ = [
  "## Pergunta: Qual o prazo de entrega para Belo Horizonte?",
  "## Resposta: De 2 a 3 dias úteis após a confirmação do pagamento.",
  "",
  "## Pergunta: Vocês aceitam Pix?",
  "## Resposta: Sim, com 5% de desconto no valor total.",
].join("\n");

const CONTENT_DOC = [
  "# Política de troca",
  "",
  "Aceitamos troca em até 30 dias corridos a partir da entrega, com o produto",
  "sem uso e na embalagem original. O frete da devolução é por nossa conta",
  "quando o defeito for de fábrica.",
].join("\n");

interface CredsAcervo {
  acervo?: { agente_a: string; agente_b: string };
}

let creds: E2eCredentials = readCredentials();

let context: BrowserContext;
let page: Page;

function agents(): { a: string; b: string } {
  const p = path.join(process.cwd(), ".e2e-creds.json");
  const current = JSON.parse(fs.readFileSync(p, "utf8")) as CredsAcervo;
  if (!current.acervo) {
    throw new Error("rode `npx tsx scripts/seed-e2e-archive.ts` antes desta spec");
  }
  return { a: current.acervo.agente_a, b: current.acervo.agente_b };
}

async function drenar(page: Page): Promise<void> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${SECRET_CRON}` },
  });
  expect(r.status(), "o dreno tem que responder 200").toBe(200);
  const summary = ((await r.json()) as { data: { failed: number; dead: number } }).data;
  expect(summary.failed + summary.dead, "nenhum handler pode ter falhado no dreno").toBe(0);
}


async function registerKeyByScreen(page: Page): Promise<void> {
  await page.getByTestId("conhecimento-cadastrar-chave").click();
  await page.getByTestId("conhecimento-chave-input").fill(KEY_OPENAI);
  await page.getByTestId("conhecimento-chave-salvar").click();


  await expect(page.getByTestId("conhecimento-chave-ok")).toBeVisible({ timeout: 30_000 });
}

test.describe("store of knowledge", () => {
  test.describe.configure({ mode: "serial", timeout: 180_000 });

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();


    context.on("page", waitForRevealOnLoads);
    page = await context.newPage();


    creds = (await loginAsAdmin(page, creds)) as E2eCredentials;
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("without embedding key, the screen SAYS — and offers the fix right there", async () => {
    await page.goto("/app/ai/knowledge/sources");



    const withoutKey = page.getByTestId("conhecimento-sem-chave");
    const withKey = page.getByTestId("conhecimento-chave-ok");
    await expect(withoutKey.or(withKey)).toBeVisible();

    if (await withoutKey.isVisible()) {

      await page.getByTestId("conhecimento-cadastrar-chave").click();
      await expect(page.getByTestId("conhecimento-chave-input")).toBeVisible();
      await page.getByTestId("conhecimento-provedor-openrouter").check();
      await expect(page.getByTestId("conhecimento-chave-input")).toHaveAttribute("placeholder", "sk-or-…");
    }
  });

  test("register material without a key: it keeps WAITING, and the screen doesn't lie", async () => {
    await page.goto("/app/ai/knowledge/sources");

    const withoutKeyLoc = page.getByTestId("conhecimento-sem-chave");
    await expect(
      withoutKeyLoc.or(page.getByTestId("conhecimento-chave-ok")).or(
        page.getByTestId("conhecimento-chave-conferindo"),
      ),
    ).toBeVisible({ timeout: 30_000 });

    const withoutKey = await withoutKeyLoc.isVisible();
    test.skip(
      !withoutKey,
      "esta organização já tem chave de embedding — o estado 'esperando' não é alcançável aqui",
    );

    await page.getByTestId("acervo-adicionar").click();

    await expect(page.getByTestId("material-aviso-sem-chave")).toBeVisible();

    await page.getByTestId("material-nome").fill(`${NAME_FAQ} espera`);
    await page.getByTestId("material-conteudo").fill(CONTENT_FAQ);
    await page.getByTestId("material-criar").click();

    await expect(page.getByText(`${NAME_FAQ} espera`)).toBeVisible({ timeout: 15_000 });

    await drenar(page);
    await page.reload();



    await expect(page.getByText("Waiting for the key").first()).toBeVisible({ timeout: 20_000 });
  });

  test("with the key registered on the screen, questions and answers become a searchable section", async () => {
    test.skip(
      KEY_OPENAI.length === 0,
      "OPENAI_API_KEY_E2E ausente: embedding com dublê provaria a chamada, não o material buscável",
    );

    await page.goto("/app/ai/knowledge/sources");

    if (await page.getByTestId("conhecimento-sem-chave").isVisible()) {
      await registerKeyByScreen(page);
    }

    await page.getByTestId("acervo-adicionar").click();
    await page.getByTestId("material-nome").fill(NAME_FAQ);
    await page.getByTestId("material-conteudo").fill(CONTENT_FAQ);
    await page.getByTestId("material-criar").click();



    await expect(page.getByText(NAME_FAQ, { exact: true })).toBeVisible({ timeout: 15_000 });

    await drenar(page);
    await page.reload();

    const card = page.locator('[data-testid^="material-"]').filter({ hasText: NAME_FAQ }).first();
    await expect(card.getByText("The agent already knows")).toBeVisible({ timeout: 30_000 });


    await card.getByRole("button", { name: "See what it learned" }).click();
    await expect(page.getByTestId("material-trechos-lista")).toContainText("2 a 3 dias úteis");
  });

  test("document sent as a file also becomes an excerpt — not just a question and answer", async () => {
    test.skip(KEY_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    await page.goto("/app/ai/knowledge/sources");

    await page.getByTestId("acervo-adicionar").click();
    await page.getByTestId("material-tipo-documento").click();
    await page.getByTestId("material-nome").fill(NAME_DOC);
    await page.getByTestId("material-arquivo").setInputFiles({
      name: "politica-de-troca.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(CONTENT_DOC, "utf8"),
    });
    await page.getByTestId("material-criar").click();

    await expect(page.getByText(NAME_DOC, { exact: true })).toBeVisible({ timeout: 20_000 });

    await drenar(page);
    await page.reload();

    const card = page.locator('[data-testid^="material-"]').filter({ hasText: NAME_DOC }).first();
    await expect(card.getByText("The agent already knows")).toBeVisible({ timeout: 30_000 });

    await card.getByRole("button", { name: "See what it learned" }).click();
    await expect(page.getByTestId("material-trechos-lista")).toContainText("30 dias corridos");
  });

  test("the assistant CHOOSES what he reads, and it’s his choice — not the first person in the organization", async () => {
    test.skip(KEY_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    const { a, b } = agents();



    await page.goto(`/app/ai/agents/${b}`);
    const section = page.getByTestId("agente-bases");
    await expect(section).toBeVisible();

    const row = section.locator("div").filter({ hasText: NAME_FAQ }).first();
    await row.getByRole("checkbox").check();
    await page.getByRole("button", { name: /Salvar/ }).first().click();
    await expect(page.getByText(/rascunho|salv/i).first()).toBeVisible({ timeout: 15_000 });

    await page.goto(`/app/ai/agents/${a}`);
    await expect(page.getByTestId("agente-bases")).toBeVisible();
    const taggedIn = await page
      .getByTestId("agente-bases")
      .getByRole("checkbox")
      .evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).checked).length);
    expect(taggedIn, "o assistente A não deveria ter herdado a marcação do B").toBe(0);
  });

  test("collection that no assistant reads is SAID — money spent without effect was invisible", async () => {
    test.skip(KEY_OPENAI.length === 0, "OPENAI_API_KEY_E2E ausente");

    await page.goto("/app/ai/knowledge/sources");

    const cardDoc = page
      .locator('[data-testid^="material-"]')
      .filter({ hasText: NAME_DOC })
      .first();
    await expect(cardDoc.getByText("no assistant yet")).toBeVisible();
  });
});
