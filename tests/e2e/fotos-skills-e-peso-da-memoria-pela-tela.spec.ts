import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { waitForRevealOnLoads, test, expect, waitForReveal, type Locator, type Page } from "./helpers/test";

import { loginAsAdmin, readCredentials, type E2eCredentials } from "./helpers/login-admin";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE =
  process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence", "tokens-visual-2026-11-01");
const PHONE = { width: 375, height: 812 };

let creds: E2eCredentials = readCredentials();

function fixturesOfPublication(): { credential_id: string; channel_session_id: string } {
  const read = () =>
    (JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as {
      elegibilidade?: { credential_id: string; channel_session_id: string };
    }).elegibilidade;
  if (!read()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-elegibilidade.ts"], { stdio: "inherit" });
  }
  const block = read();
  if (!block) throw new Error("bloco `elegibilidade` ausente depois do seed — veja a saída de seed-e2e-elegibilidade.ts");
  return block;
}

const PUBLICAVEL = fixturesOfPublication();

test.use({ locale: "pt-BR" });
test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  creds = await loginAsAdmin(page, creds);
});

async function photo(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function createAgent(page: Page, name: string): Promise<string> {
  const r = await page.request.post("/api/v1/ai/agents", {
    data: {
      name: name,
      version: {
        system_prompt: "Você é a recepção de uma clínica. Atenda com educação, em pt-BR.",
        provider: "anthropic",
        model: "claude-sonnet-4-6",
        credential_id: PUBLICAVEL.credential_id,
        channel_session_id: PUBLICAVEL.channel_session_id,
      },
    },
  });
  expect(r.status(), `a fixture do agente não nasceu: ${await r.text()}`).toBe(201);
  return ((await r.json()) as { data: { agent: { id: string } } }).data.agent.id;
}

async function publish(page: Page, n: number): Promise<void> {
  const button = page.getByRole("button", { name: `Publicar v${n}` }).first();
  const motivo = page.getByTestId("motivo-do-publicar");
  const why = (await motivo.count()) > 0 ? await motivo.innerText() : "";
  await expect(button, `o Publicar v${n} devia estar livre (motivo na tela: "${why}")`).toBeEnabled();
  await button.click();
  await page.getByRole("alertdialog").getByRole("button", { name: `Publicar v${n}` }).click();
  await expect(page.getByText(`v${n} publicada e ativa.`)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(`Publicado v${n}`, { exact: true })).toBeVisible({ timeout: 30_000 });
}

interface Measurement {
  largura: number;
  direita: number;
  scrollWidth: number;
  clientWidth: number;
  docScrollWidth: number;
  docClientWidth: number;
}

async function measure(control: Locator, box: Locator): Promise<Measurement> {
  await box.scrollIntoViewIfNeeded();
  const width = await control.evaluate((el) => el.getBoundingClientRect().width);
  return box.evaluate(
    (el, widthOfControl) => ({
      largura: Math.round(widthOfControl * 10) / 10,
      direita: Math.round(el.getBoundingClientRect().right * 10) / 10,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
    }),
    width,
  );
}

function fitsWithoutRolar(m: Measurement, where: string): void {
  expect(m.largura, `${where}: o controle não tem largura`).toBeGreaterThan(0);
  expect(m.scrollWidth, `${where}: a caixa rola na horizontal`).toBeLessThanOrEqual(m.clientWidth);
  expect(m.direita, `${where}: a caixa passa da borda de ${PHONE.width}px`).toBeLessThanOrEqual(PHONE.width);
  expect(m.docScrollWidth, `${where}: a PÁGINA rola na horizontal`).toBeLessThanOrEqual(m.docClientWidth);
}

test.describe("View photos the customer sends, per agent", () => {
  test("is born on, shutdown + save + publish survives on reload, and Diff shows the switch", async ({
    page,
  }) => {
    await page.goto("/app/ai/agents/new");
    await expect(page.locator("#image_vision_enabled")).toHaveAttribute("aria-checked", "true");

    const name = `E2E Fotos ${Date.now()}`;
    const agentId = await createAgent(page, name);
    try {
      await page.goto(`/app/ai/agents/${agentId}`);
      await expect(page.getByRole("heading", { name: name })).toBeVisible();

      const key = page.locator("#image_vision_enabled");
      await expect(key).toHaveAttribute("aria-checked", "true");
      await expect(page.getByText("See the photos the client sends", { exact: true })).toBeVisible();
      const help = page.getByTestId("visao-de-foto-ajuda");
      await expect(help).toContainText("cada foto descrita é uma chamada paga");
      await expect(help).toContainText("PDF não muda com esta opção");
      console.info(`[prova-fotos] ajuda="${(await help.innerText()).trim()}"`);
      await help.scrollIntoViewIfNeeded();
      await photo(page, "fotos-01-padrao-ligado");

      await publish(page, 1);

      await key.click();
      await expect(key).toHaveAttribute("aria-checked", "false");
      const save = page.getByRole("button", { name: "Save draft" });
      await expect(save, "desligar a chave de fotos não contou como mudança a salvar").toBeEnabled();
      await save.click();
      await expect(page.getByText("Rascunho v2 salvo.")).toBeVisible({ timeout: 30_000 });
      await publish(page, 2);

      await page.reload();
      await expect(page.getByRole("heading", { name: name })).toBeVisible();
      await expect(page.locator("#image_vision_enabled")).toHaveAttribute("aria-checked", "false");
      await page.getByTestId("visao-de-foto-ajuda").scrollIntoViewIfNeeded();
      await photo(page, "fotos-02-desligada-depois-de-recarregar");

      await page.getByRole("tab", { name: "History" }).click();
      const rowV2 = page.locator("li").filter({ has: page.locator("span.font-mono", { hasText: /^v2$/ }) });
      await rowV2.getByRole("button", { name: "Compare" }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Diff v1 ↔ v2" })).toBeVisible();
      const switchValue = dialog.locator("tr").filter({ hasText: "image_vision_enabled" });
      await expect(switchValue).toHaveCount(1);
      const celulas = (await switchValue.locator("td").allInnerTexts()).map((s) => s.trim());
      console.info(`[prova-fotos] diff=${JSON.stringify(celulas)}`);
      expect(celulas).toEqual(["image_vision_enabled", "true", "false"]);
      await photo(page, "fotos-03-diff-v1-v2");
      await page.keyboard.press("Escape");

      await page.setViewportSize(PHONE);
      await page.reload();
      await page.getByRole("tab", { name: "History" }).click();
      const tabConfig = page.getByRole("tab", { name: "Configuration" });
      await tabConfig.click({ timeout: 15_000 });
      await expect(tabConfig).toHaveAttribute("aria-selected", "true");
      const queue = await tabConfig.evaluate((tab) => {
        const list = tab.parentElement!;
        return {
          abaLeft: Math.round(tab.getBoundingClientRect().left),
          listaLeft: Math.round(list.getBoundingClientRect().left),
          listaScrollWidth: list.scrollWidth,
          listaClientWidth: list.clientWidth,
        };
      });
      console.info(`[prova-fotos] 375px abas ${JSON.stringify(queue)}`);
      expect(queue.abaLeft, "a primeira aba saiu pela esquerda da fila").toBeGreaterThanOrEqual(queue.listaLeft);
      const box = page.getByTestId("visao-de-foto-ajuda").locator("..");
      const m = await measure(page.locator("#image_vision_enabled"), box);
      console.info(`[prova-fotos] 375px ${JSON.stringify(m)}`);
      fitsWithoutRolar(m, "chave de fotos a 375px");
      await photo(page, "fotos-04-375px");
    } finally {
      await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});

const TEXT_SHORT =
  "Atendimento de segunda a sexta, das 9h às 18h. Nunca prometa desconto sem falar com um humano. " +
  "Chame o cliente pelo primeiro nome. Consulta de avaliação custa R$ 150 e pode ser parcelada em duas vezes. " +
  "Se o cliente pedir para remarcar, ofereça os dois próximos horários livres. " +
  "Retorno em até 30 dias não é cobrado.";

async function tokensInScreen(page: Page): Promise<number> {
  const text = await page.getByTestId("memoria-peso").innerText();
  const m = text.match(/≈\s*([\d.]+)\s*tokens/);
  expect(m, `o peso não está em tokens: "${text}"`).not.toBeNull();
  return Number(m![1]!.replace(/\./g, ""));
}

async function saveLimit(page: Page, value: number): Promise<void> {
  const field = page.locator("#memoria-limite-tokens");
  await field.fill(String(value));
  await page.getByTestId("memoria-limite").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(field).toHaveValue(String(value));
}

test.describe("AI Memory weight warning limit", () => {
  test("the admin drops it to 100 and the warning lights up with short text; is saved; the manager only reads", async ({
    page,
    browser,
  }, testInfo) => {
    await page.goto("/app/ai/memory");
    const field = page.locator("#memoria-limite-tokens");
    await expect(field).toHaveValue("1500");
    await expect(page.getByTestId("memoria-limite")).toContainText("Show the weight warning above");
    await expect(page.getByText(/^Recomendado: 1\.500 tokens\./)).toBeVisible();

    const textarea = page.locator("textarea").first();
    await textarea.fill(TEXT_SHORT);
    const tokens = await tokensInScreen(page);
    console.info(`[prova-memoria] peso="${(await page.getByTestId("memoria-peso").innerText()).trim()}"`);
    expect(tokens, "o texto da prova precisa pesar entre 100 e 1500 tokens").toBeGreaterThan(100);
    expect(tokens).toBeLessThan(1500);
    await expect(page.getByTestId("memoria-peso-aviso")).toHaveCount(0);

    try {
      await saveLimit(page, 100);
      const notice = page.getByTestId("memoria-peso-aviso");
      await expect(notice).toBeVisible();
      const style = await notice.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return { altura: r.height, cor: s.color, display: s.display, visibility: s.visibility };
      });
      console.info(`[prova-memoria] aviso="${(await notice.innerText()).trim()}" ${JSON.stringify(style)}`);
      expect(style.altura).toBeGreaterThan(0);
      expect(style.visibility).toBe("visible");
      await photo(page, "memoria-01-limite-100-aviso-aceso");

      await page.reload();
      await expect(page.locator("#memoria-limite-tokens")).toHaveValue("100");
      await page.locator("textarea").first().fill(TEXT_SHORT);
      await expect(page.getByTestId("memoria-peso-aviso")).toBeVisible();
      await photo(page, "memoria-02-depois-de-recarregar");

      await page.setViewportSize(PHONE);
      const m = await measure(page.locator("#memoria-limite-tokens"), page.getByTestId("memoria-limite"));
      console.info(`[prova-memoria] 375px ${JSON.stringify(m)}`);
      fitsWithoutRolar(m, "campo do limite a 375px");
      await photo(page, "memoria-03-375px");

      const ctx = await browser.newContext({ baseURL: testInfo.project.use.baseURL, locale: "pt-BR" });
      ctx.on("page", waitForRevealOnLoads);
      try {
        const manager = await ctx.newPage();
        await manager.goto("/login");
        await manager.locator("#email").fill(creds.users.manager!.email);
        await manager.locator("#password").fill(creds.password);
        await manager.getByRole("button", { name: "Log in", exact: true }).click();
        await manager.waitForURL(/\/app(\/|$)/, { timeout: 60_000 });
        await manager.goto("/app/ai/memory");
        await waitForReveal(manager);
        const reading = manager.getByTestId("memoria-limite");
        await expect(reading).toHaveText("Mostrar o aviso de peso acima de 100 tokens");
        console.info(`[prova-memoria] gerente="${(await reading.innerText()).trim()}"`);
        await expect(manager.locator("#memoria-limite-tokens")).toHaveCount(0);
        await expect(reading.getByRole("button", { name: "Save" })).toHaveCount(0);
        await manager.locator("textarea").first().fill(TEXT_SHORT);
        await expect(manager.getByTestId("memoria-peso-aviso")).toBeVisible();
        await manager.screenshot({ path: path.join(EVIDENCE, "memoria-04-gerente-so-le.png"), fullPage: true });
      } finally {
        await ctx.close();
      }
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto("/app/ai/memory");
      if ((await page.locator("#memoria-limite-tokens").inputValue()) !== "1500") {
        await saveLimit(page, 1500);
      }
    }
    await page.reload();
    await expect(page.locator("#memoria-limite-tokens")).toHaveValue("1500");
  });
});

test.describe("Skills per agent", () => {
  test("Switching to your own list with a marked skill survives on reload", async ({ page }) => {
    const name = `E2E Skills ${Date.now()}`;
    const agentId = await createAgent(page, name);
    try {
      await page.goto(`/app/ai/agents/${agentId}`);
      await expect(page.getByRole("heading", { name: name })).toBeVisible();

      const section = page.getByTestId("agente-skills");
      const all = page.getByTestId("skills-todas");
      await expect(section.getByText("Use all of the organization's skills (default)")).toBeVisible();
      await expect(all).toBeChecked();

      await all.uncheck();
      const boxes = page.getByTestId("skills-lista").locator('input[type="checkbox"]');
      const quantas = await boxes.count();
      expect(quantas, "a organização devia ter skills de plataforma do baseline").toBeGreaterThan(0);
      for (let i = 0; i < quantas; i++) await boxes.nth(i).uncheck();
      await expect(page.getByTestId("skills-nenhuma-marcada")).toBeVisible();
      const chosen = boxes.first();
      const idOfChosen = (await chosen.getAttribute("data-testid"))!;
      await chosen.check();
      console.info(`[prova-skills] marcada=${idOfChosen} de ${quantas}`);
      await photo(page, "skills-01-lista-propria-antes-de-salvar");

      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(page.getByText(/^Rascunho v\d+ salvo\.$/)).toBeVisible({ timeout: 30_000 });

      await page.reload();
      await expect(page.getByRole("heading", { name: name })).toBeVisible();
      await expect(page.getByTestId("skills-todas")).not.toBeChecked();
      await expect(page.getByTestId(idOfChosen)).toBeChecked();
      const marked = await page
        .getByTestId("skills-lista")
        .locator('input[type="checkbox"]:checked')
        .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
      console.info(`[prova-skills] depois de recarregar marcadas=${JSON.stringify(marked)}`);
      expect(marked).toEqual([idOfChosen]);
      await page.getByTestId("agente-skills").scrollIntoViewIfNeeded();
      await photo(page, "skills-02-depois-de-recarregar");
    } finally {
      await page.request.delete(`/api/v1/ai/agents/${agentId}`);
    }
  });
});
