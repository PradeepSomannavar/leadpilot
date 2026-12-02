import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";

import { loginComoAdmin } from "./helpers/login-admin";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "ia-360-w1");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string };
  capacidades?: { agent_id: string; version_id: string };
}

function seed(script: string): void {
  execFileSync("npx", ["tsx", `scripts/${script}`], { stdio: "inherit" });
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) seed("seed-e2e-credentials.ts");
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!c.users?.manager) {
    seed("seed-e2e-credentials.ts");
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  if (!c.capacidades) {
    seed("seed-e2e-followup-agent.ts");
    seed("seed-e2e-capacidades.ts");
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  return c;
}

let creds = loadCreds();
const AGENT = creds.capacidades!.agent_id;

const TOOLS_DO_SEED = [
  "crm_get_lead",
  "crm_move_lead_stage",
  "crm_list_leads",
  "crm_find_free_slots",
  "crm_list_appointments",
  "crm_book_appointment",
  "crm_reschedule_appointment",
  "crm_list_pipelines",
  "crm_list_event_types",
  "crm_list_human_cases",
  "crm_list_knowledge_sources",
];

const SEND = "crm_send_whatsapp_message";
const READING = "crm_get_conversation_history";

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

async function signInHowAdmin(page: Page): Promise<void> {
  creds = (await loginComoAdmin(page, creds)) as typeof creds;
}

async function openConfiguration(page: Page): Promise<void> {
  await page.goto(`/app/ai/agents/${AGENT}`);
  await page.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });
}

function capacity(page: Page, name: string) {
  return page.getByTestId(`capacidade-${name}`).first();
}

async function isMarked(page: Page, name: string): Promise<boolean> {
  return (await capacity(page, name).getAttribute("data-marcada")) === "sim";
}

async function consumption(page: Page): Promise<string> {
  return (await page.getByTestId("consumo-teto").textContent()) ?? "";
}

async function saveDraft(page: Page): Promise<void> {
  await page.getByRole("button", { name: /salvar rascunho/i }).click();
  await expect(page.getByText(/Rascunho v\d+ salvo/)).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(() => {
  fs.mkdirSync(EVIDENCE, { recursive: true });
});

test.describe("Configure what the agent can do", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeEach(async ({ page }) => {
    await signInHowAdmin(page);
  });

  test("the journeys appear in Portuguese, with explanation and counting", async ({ page }) => {
    await openConfiguration(page);

    await expect(page.getByText("Handle and reply")).toBeVisible();
    await expect(page.getByText("Sell and move the pipeline")).toBeVisible();
    await expect(
      page.getByText(/O agente lê a conversa, entende o histórico/),
    ).toBeVisible();

    const box = await page.getByTestId("pacote-atender").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { largura: r.width, altura: r.height, esquerda: r.left, direita: r.right };
    });
    const widthOfWindow = await page.evaluate(() => window.innerWidth);
    expect(box.altura).toBeGreaterThan(60);
    expect(box.largura).toBeGreaterThan(300);
    expect(box.esquerda).toBeGreaterThanOrEqual(0);
    expect(box.direita).toBeLessThanOrEqual(widthOfWindow);

    await expect(page.getByTestId("contagem-reter")).toContainText(
      /\d+ de \d+ capacidades? ligadas?/,
    );

    await page
      .getByTestId("tool-picker")
      .screenshot({ path: path.join(EVIDENCE, "w1-capacidades-por-jornada.png") });
  });

  test("linking a journey DOES NOT give the agent the right to send WhatsApp", async ({ page }) => {
    await openConfiguration(page);

    const before = await consumption(page);
    expect(before).toMatch(new RegExp(`de ${TETO_TOOLS_POR_AGENTE}$`));

    await page.getByTestId("switch-pacote-atender").click();
    await expect(page.getByTestId("aviso-teto")).toContainText(/faltam? 1 vaga/);
    await expect(
      page.getByTestId("pacote-atender").getByTestId("aviso-teto"),
      "a recusa precisa aparecer onde a pessoa clicou",
    ).toBeVisible();
    await expect(
      page.getByTestId("pacote-atender"),
      "recusar significa NÃO aplicar: pacote meio-ligado seria o pior dos dois mundos",
    ).not.toHaveAttribute("data-estado", "ligado");

    await page.getByTestId("toggle-avancado").click();
    await page.getByTestId("lista-avancada").waitFor({ state: "visible" });
    await page
      .getByTestId(`capacidade-${TOOLS_DO_SEED[2]}`)
      .locator("input[type=checkbox]")
      .click();
    await page.getByTestId("toggle-avancado").click();

    await page.getByTestId("switch-pacote-atender").click();

    await expect(page.getByTestId("pacote-atender")).toHaveAttribute(
      "data-estado",
      "ligado",
    );
    await page.getByTestId("toggle-avancado").click();
    await page.getByTestId("lista-avancada").waitFor({ state: "visible" });
    await expect.poll(() => isMarked(page, READING), { timeout: 5_000 }).toBe(true);

    expect(await isMarked(page, SEND)).toBe(false);

    await expect(page.getByTestId("criticas-atender")).toHaveCount(0);

    await expect(page.getByTestId(`motivo-nao-marcavel-${SEND}`)).toBeVisible();
    await expect(capacity(page, SEND).locator("input[type=checkbox]")).toBeDisabled();

    expect(await consumption(page)).not.toBe(before);
    await page
      .getByTestId("tool-picker")
      .screenshot({ path: path.join(EVIDENCE, "w1-pacote-ligado-sem-envio.png") });

    await page.getByTestId("switch-pacote-atender").click();
    await expect.poll(() => isMarked(page, SEND), { timeout: 5_000 }).toBe(false);
    await expect.poll(() => isMarked(page, READING), { timeout: 5_000 }).toBe(false);
  });

  test("advanced mode reveals the datasheet and technical name", async ({ page }) => {
    await openConfiguration(page);

    await expect(page.getByTestId("lista-avancada")).toHaveCount(0);

    await page.getByTestId("toggle-avancado").click();
    const list = page.getByTestId("lista-avancada");
    await expect(list).toBeVisible();
    await expect(list).toContainText(SEND);
    await expect(list).toContainText("Send WhatsApp message");
    await expect(list).toContainText("Effect that can't be undone");

    const heightOfList = await list.evaluate((el) => el.getBoundingClientRect().height);
    expect(heightOfList).toBeGreaterThan(200);

    await list.screenshot({ path: path.join(EVIDENCE, "w1-modo-avancado.png") });
  });

  test("choice survives when saving and reloading", async ({ page }) => {
    await openConfiguration(page);

    await expect(page.getByTestId("consumo-teto")).toHaveText(
      `${TOOLS_DO_SEED.length} de ${TETO_TOOLS_POR_AGENTE}`,
    );

    await page.getByTestId("switch-pacote-vender").click();
    await expect(page.getByTestId("pacote-vender")).toHaveAttribute("data-estado", "ligado");
    const consumptionAfterOfCall = await consumption(page);

    await saveDraft(page);

    await page.reload();
    await page.getByTestId("tool-picker").waitFor({ state: "visible" });
    await expect(page.getByTestId("pacote-vender")).toHaveAttribute("data-estado", "ligado");
    expect(await consumption(page)).toBe(consumptionAfterOfCall);

    seed("seed-e2e-capacidades.ts");
    await page.reload();
    await page.getByTestId("tool-picker").waitFor({ state: "visible" });
    await expect(page.getByTestId("consumo-teto")).toHaveText(
      `${TOOLS_DO_SEED.length} de ${TETO_TOOLS_POR_AGENTE}`,
    );
  });
});

test.describe("See the agent working", () => {
  test.describe.configure({ timeout: 240_000 });

  test("the dashboard shows actual usage, and what to do with each number", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto(`/app/ai/agents/${AGENT}`);
    await page.getByRole("tab", { name: /capacidades/i }).click();

    const panel = page.getByTestId("uso-das-capacidades");
    await panel.waitFor({ state: "visible" });

    await expect(page.getByTestId("uso-total")).toHaveText("6");
    await expect(page.getByTestId("uso-falhas")).toHaveText("2");

    const moved = page.getByTestId("uso-crm_move_lead_stage");
    await expect(moved).toHaveAttribute("data-sinal", "so_falha");
    await expect(moved).toContainText(/Todas as 2 tentativas falharam/);

    const read = page.getByTestId("uso-crm_get_lead");
    await expect(read).toHaveAttribute("data-sinal", "saudavel");
    await expect(read).toContainText("3");

    const never = page.getByTestId("uso-crm_list_leads");
    await expect(never).toHaveAttribute("data-sinal", "nunca_usada");
    await expect(never).toContainText(/nunca usada nos últimos 30 dias/);

    const buscou = page.getByTestId("uso-crm_search_contacts");
    await expect(buscou).toHaveAttribute("data-sinal", "fora_da_configuracao");
    await expect(buscou).toContainText(/sem ela estar ligada nesta configuração/);
    await expect(buscou).toContainText("desligada");

    const signals = await panel.evaluate((el) =>
      [...el.querySelectorAll("[data-sinal]")].map((n) => n.getAttribute("data-sinal")),
    );
    expect(signals[0]).toBe("so_falha");
    expect(signals.indexOf("saudavel")).toBe(signals.length - 1);

    await panel.screenshot({ path: path.join(EVIDENCE, "w1-uso-das-capacidades.png") });
  });
});
