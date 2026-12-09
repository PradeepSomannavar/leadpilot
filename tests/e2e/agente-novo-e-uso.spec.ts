import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { loginAsAdmin, readCredentials, type E2eCredentials } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), "evidence", "ai-360-w1");

let credentials: E2eCredentials = readCredentials();

test.use({ locale: "pt-BR" });

test.describe.configure({ timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  credentials = await loginAsAdmin(page, credentials);
});

test.describe("Create an agent from the screen", () => {
  test("the form opens and says what is missing before letting it be created", async ({ page }) => {
    await page.goto("/app/ai/agents/new");
    await expect(page.getByRole("heading", { name: /novo agent/i })).toBeVisible();

    const create = page.getByRole("button", { name: /criar agent/i });
    await expect(create).toBeDisabled();

    for (const exigencia of [/escolha o modelo/i, /escolha a chave de acesso/i]) {
      await expect(page.getByText(exigencia).first()).toBeVisible();
    }

    await expect(
      page.getByText(/o rascunho salva|rascunho salva sem ele/i).first(),
    ).toBeVisible();

    await page.screenshot({
      path: path.join(EVIDENCE, "w1-nova-01-tela-de-criar.png"),
      fullPage: true,
    });
  });

  test("I fill it in as a person would and the agent is born, with the capabilities that I linked", async ({
    page,
  }) => {
    await page.goto("/app/ai/agents/new");
    const name = `Recepção da Clínica ${Date.now()}`;

    await page.locator("#name").fill(name);
    await page
      .locator("textarea")
      .first()
      .fill(
        "Você é a recepção de uma clínica odontológica. Atenda com educação, responda dúvidas sobre horários e ajude a marcar consulta.",
      );

    for (const id of ["model", "credential_id", "channel_session_id"]) {
      const trigger = page.locator(`#${id}`);
      if ((await trigger.count()) === 0) continue;
      await trigger.click();
      const options = page.getByRole("option");
      const quantas = await options.count();
      expect(quantas, `o campo "${id}" abriu sem nenhuma opção para escolher`).toBeGreaterThan(0);
      await options.first().click();
      await expect(trigger).not.toContainText(/^Selecione/);
    }

    await page.getByTestId("switch-pacote-atender").click();
    await expect(page.getByTestId("pacote-atender")).toHaveAttribute("data-estado", "ligado");
    const connected = await page.getByTestId("consumo-teto").textContent();

    await page.screenshot({
      path: path.join(EVIDENCE, "w1-nova-02-preenchido.png"),
      fullPage: true,
    });

    const create = page.getByRole("button", { name: /criar agent/i });
    await expect(create).toBeEnabled();
    await create.click();

    await page.waitForURL(/\/app\/ai\/agents\/[0-9a-f-]{36}/, { timeout: 30_000 });
    await expect(page.getByText(name).first()).toBeVisible();

    await page.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 60_000 });
    await expect(page.getByTestId("consumo-teto")).toHaveText(connected!.trim());
    await expect(page.getByTestId("pacote-atender")).toHaveAttribute("data-estado", "ligado");

    await page.screenshot({
      path: path.join(EVIDENCE, "w1-nova-03-agente-criado.png"),
      fullPage: true,
    });

    await page.goto("/app/ai/agents");
    await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
  });

  test("the screen provides a path to what it requires, without requiring the user to guess", async ({
    page,
  }) => {
    await page.goto("/app/ai/agents/new");
    await expect(page.getByRole("heading", { name: /novo agent/i })).toBeVisible();

    const paths = await page.evaluate(() =>
      [...document.querySelectorAll("a[href]")]
        .map((a) => `${(a.textContent ?? "").trim()} -> ${a.getAttribute("href")}`)
        .filter((t) => /credencial|conex|whatsapp|numero|número|canal/i.test(t)),
    );

    expect(
      paths.length,
      "a tela exige credencial e número de WhatsApp e não oferece nenhum link para conseguir os dois",
    ).toBeGreaterThan(0);
  });
});

test.describe("Look at AI consumption", () => {
  test("the screen shows the period numbers and names what they are", async ({ page }) => {
    await page.goto("/app/ai/usage");
    await expect(page.getByRole("heading", { name: /uso de ia/i })).toBeVisible();

    for (const label of [
      /custo no período/i,
      /chamadas de ia/i,
      /turnos do agente/i,
      /taxa de cache/i,
      /tempo de uma chamada à ia/i,
    ]) {
      await expect(page.getByText(label).first()).toBeVisible();
    }
    for (const old of [/atendimentos com ia/i, /^tempo de resposta$/i]) {
      await expect(page.getByText(old)).toHaveCount(0);
    }

    const lixo = await page.evaluate(() =>
      [...document.querySelectorAll("main *")]
        .filter((el) => el.children.length === 0)
        .map((el) => (el.textContent ?? "").trim())
        .filter((t) => /\bNaN\b|\bundefined\b|\bInfinity\b|\[object/i.test(t)),
    );
    expect(lixo, `a tela mostrou valor inválido: ${JSON.stringify(lixo)}`).toEqual([]);

    await page.screenshot({
      path: path.join(EVIDENCE, "w1-uso-01-tela.png"),
      fullPage: true,
    });
  });

  test("a period without any data is explained, it is not left blank", async ({ page }) => {
    await page.goto("/app/ai/usage");
    await expect(page.getByRole("heading", { name: /uso de ia/i })).toBeVisible();

    const of = page.locator('input[type="date"]').first();
    const until = page.locator('input[type="date"]').nth(1);
    await of.fill("2020-01-01");
    await until.fill("2020-01-31");
    await page.waitForTimeout(2500);

    const body = await page.locator("main").innerText();
    expect(
      /sem dados|nenhum|0/i.test(body),
      "período vazio não disse nada ao usuário",
    ).toBe(true);

    await page.screenshot({
      path: path.join(EVIDENCE, "w1-uso-02-periodo-vazio.png"),
      fullPage: true,
    });
  });
});
