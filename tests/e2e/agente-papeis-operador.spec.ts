import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

import { test, expect, esperarARevelacaoNasCargas, type Browser, type Page } from "./helpers/test";

import { loginComoAdmin, lerCreds, type CredsE2E } from "./helpers/login-admin";

import { CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA } from "@/lib/ai/guardrails/lista-de-conferencia";
let credentials: CredsE2E = lerCreds();

test.use({ locale: "pt-BR" });

test.describe.configure({ timeout: 240_000 });

test.beforeAll(() => {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-capacidades.ts"], { stdio: "inherit" });
  credentials = lerCreds();
});

test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({ locale: "pt-BR" });
  context.on("page", esperarARevelacaoNasCargas);
  page = await context.newPage();
  credentials = await loginComoAdmin(page, credentials);
});

test.afterAll(async () => {
  await page?.context().close();
});

function agentOfTeste(): string {
  const id = credentials.capacidades?.agent_id;
  if (id === undefined || id === "") {
    throw new Error(
      "`.e2e-creds.json` sem `capacidades.agent_id` — o beforeAll deveria ter semeado. " +
        "Rode `pnpm exec tsx scripts/seed-e2e-capacidades.ts` com o ambiente do e2e.",
    );
  }
  return id;
}

async function abrirtabOfOperador(): Promise<void> {
  await page.goto(`/app/ai/agents/${agentOfTeste()}`);

  const boxspending = await page.evaluate(
    () => document.querySelectorAll('div[hidden][id^="S:"]').length,
  );
  expect(
    boxspending,
    "a caixa do streaming SSR sobrou depois do goto — a espera da revelação não valeu",
  ).toBe(0);

  await page.getByTestId("papel-operacao").click();
}

test.describe("The paper flap that organizes the system", () => {
  test("the THREE roles appear, and the names say what each one does", async () => {
    await page.goto(`/app/ai/agents/${agentOfTeste()}`);

    await expect(page.getByTestId("papel-conversa")).toHaveText(/conversa com o cliente/i);
    await expect(page.getByTestId("papel-operacao")).toHaveText(/organiza o sistema/i);
    await expect(page.getByTestId("papel-seguranca")).toHaveText(/confere antes de enviar/i);
  });

  test("the checking paper shows the entire list, open, and without decorative switch", async () => {
    await page.goto(`/app/ai/agents/${agentOfTeste()}`);
    await page.getByTestId("papel-seguranca").click();

    const panel = page.getByTestId("painel-de-seguranca");
    await expect(panel).toBeVisible();

    const height = await panel.evaluate((el) => el.getBoundingClientRect().height);
    expect(height, "o painel está no DOM e não ocupa espaço na tela").toBeGreaterThan(100);

    const items = panel.locator('[data-testid^="item-conferencia-"]');
    await expect(items).toHaveCount([...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].length);

    const withChoice = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].filter((c) => c.escolha !== null);
    expect(
      withChoice.filter((c) => c.escolha?.consultaModelo).length,
      "as camadas pagas (que consultam modelo) continuam sendo duas",
    ).toBe(2);
    await expect(panel.locator('[data-testid^="conferencia-"][role="switch"]')).toHaveCount(withChoice.length);

    const CARTOESDECLARADOS = ["ajustes-de-estilo"];
    const soltos = await panel.evaluate(
      (el, cards) =>
        Array.from(el.querySelectorAll('[role="switch"]'))





          .filter((s) => !s.getAttribute("data-testid")?.startsWith("conferencia-"))
          .filter((s) => !cards.some((c) => s.closest(`[data-testid="${c}"]`)))
          .map((s) => s.getAttribute("data-testid") ?? s.outerHTML.slice(0, 80)),
      CARTOESDECLARADOS,
    );
    expect(soltos, "interruptor no painel de segurança sem categoria declarada").toEqual([]);

    const record = panel.getByTestId("item-conferencia-registro_sem_efeito");
    await expect(record).toBeVisible();
    await expect(record.getByText("Conferir a escrita antes de afirmar registro", { exact: true })).toBeVisible();
    await expect(record).toContainText("nenhuma escrita neste turno");
    const fixed = record.getByTestId("conferencia-registro_sem_efeito-fixa");
    await expect(fixed).toBeVisible();
    await expect(fixed).toContainText("This can't be turned off.");
    await expect(fixed).toContainText("Regra fixa, sem custo.");
    await expect(record.getByRole("switch")).toHaveCount(0);
    mkdirSync("evidence/registro-no-envio", { recursive: true });
    await record.screenshot({ path: "evidence/registro-no-envio/linha-fixa.png" });
  });

  test("turned off, the screen tells you what KEEP happening — not just what stops", async () => {
    await abrirtabOfOperador();

    const notice = page.getByTestId("operador-consequencia");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/continua atendendo/i);
    await expect(notice).toContainText(/registrado sozinho/i);
    await expect(notice).toContainText(/decidir sobre a operação/i);
  });

  test("off, does not offer configuration that will not be valid", async () => {
    await abrirtabOfOperador();
    await expect(page.getByTestId("operador-capacidades")).toBeHidden();
  });

  test("calling reveals the role's choices, and they are his ONLY", async () => {
    await abrirtabOfOperador();
    await page.getByTestId("operador-liga").click();

    await expect(page.getByTestId("operador-capacidades")).toBeVisible();
    await expect(page.getByText(/só deste papel/i)).toBeVisible();
    await expect(page.getByTestId("operador-sem-capacidade")).toContainText(/prometer algo/i);
  });

  test("the SURVIVE choice when reloading — the case that catches the lost field midway", async () => {
    await abrirtabOfOperador();

    await expect(page.getByTestId("operador-consequencia")).toBeVisible();

    await page.getByTestId("operador-liga").click();
    await expect(page.getByTestId("operador-capacidades")).toBeVisible();

    await page.getByRole("button", { name: /salvar rascunho/i }).click();
    await expect(page.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await page.getByTestId("papel-operacao").click();

    await expect(
      page.getByTestId("operador-capacidades"),
      "o papel voltou desligado depois do refresh — algum ponto do caminho não " +
        "carrega operator_enabled (ver agent-version-columns-drift.test.ts)",
    ).toBeVisible();
    await expect(page.getByTestId("operador-consequencia")).toBeHidden();
  });

  test("the role model inherits again, and this also survives the refresh", async () => {
    await abrirtabOfOperador();
    await page.getByTestId("operador-liga").click();

    await expect(page.getByTestId("operador-modelo-herdar")).toBeHidden();

    await page.getByRole("button", { name: /salvar rascunho/i }).click();
    await expect(page.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await page.getByTestId("papel-operacao").click();
    await expect(page.getByTestId("operador-modelo-herdar")).toBeHidden();
  });

  test("the paper screen does not speak OUR language", async () => {
    await abrirtabOfOperador();
    await page.getByTestId("operador-liga").click();

    const body = (await page.locator("main").innerText()).toLowerCase();
    for (const jargao of ["operator_", "tool_ids", "mcp", "payload", "job_queue"]) {
      expect(body, `vocabulário interno na tela: ${jargao}`).not.toContain(jargao);
    }
  });
});
