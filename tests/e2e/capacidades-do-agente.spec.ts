import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { TETO_TOOLS_POR_AGENTE } from "@/lib/mcp/tools/selecao-por-pacote";

import { loginComoAdmin } from "./helpers/login-admin";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), "evidence", "ia-360-w1");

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
const AGENTE = creds.capacidades!.agent_id;

/** O que o seed deixa ligado — o cenário conhecido de onde os casos partem. */
const TOOLS_DO_SEED = [
  // As três originais primeiro: o caso do teto desliga `TOOLS_DO_SEED[2]` para
  // liberar exatamente uma vaga, e a ordem é o que mantém esse índice válido.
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

const ENVIO = "crm_send_whatsapp_message";
/** Uma que entra: leitura pura, dentro de "Atender e responder". */
const LEITURA = "crm_get_conversation_history";

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

async function entrarComoAdmin(page: Page): Promise<void> {
  creds = (await loginComoAdmin(page, creds)) as typeof creds;
}

async function abrirConfiguracao(page: Page): Promise<void> {
  await page.goto(`/app/ai/agents/${AGENTE}`);
  // A primeira renderização desta rota em `next start` leva dezenas de
  // segundos (medido: >30s no primeiro acesso, 4s nos seguintes).
  await page.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });
}

/** Marcada ou não, lido do atributo que o componente publica. */
function capacidade(page: Page, name: string) {
  return page.getByTestId(`capacidade-${name}`).first();
}

async function estaMarcada(page: Page, name: string): Promise<boolean> {
  return (await capacidade(page, name).getAttribute("data-marcada")) === "sim";
}

async function consumo(page: Page): Promise<string> {
  return (await page.getByTestId("consumo-teto").textContent()) ?? "";
}

async function salvarRascunho(page: Page): Promise<void> {
  await page.getByRole("button", { name: /salvar rascunho/i }).click();
  await expect(page.getByText(/Rascunho v\d+ salvo/)).toBeVisible({ timeout: 20_000 });
}

test.beforeEach(() => {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
});

test.describe("Configurar o que o agente pode fazer", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeEach(async ({ page }) => {
    await entrarComoAdmin(page);
  });

  test("as jornadas aparecem em português, com explicação e contagem", async ({ page }) => {
    await abrirConfiguracao(page);

    // Os 6 pacotes estão na tela, e o texto é o que uma pessoa lê — não id.
    await expect(page.getByText("Handle and reply")).toBeVisible();
    await expect(page.getByText("Sell and move the pipeline")).toBeVisible();
    await expect(
      page.getByText(/O agente lê a conversa, entende o histórico/),
    ).toBeVisible();

    // Medida por ferramenta, não a olho: o card tem área real e cabe na tela.
    const caixa = await page.getByTestId("pacote-atender").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { largura: r.width, altura: r.height, esquerda: r.left, direita: r.right };
    });
    const larguraDaJanela = await page.evaluate(() => window.innerWidth);
    expect(caixa.altura).toBeGreaterThan(60);
    expect(caixa.largura).toBeGreaterThan(300);
    expect(caixa.esquerda).toBeGreaterThanOrEqual(0);
    expect(caixa.direita).toBeLessThanOrEqual(larguraDaJanela);

    await expect(page.getByTestId("contagem-reter")).toContainText(
      /\d+ de \d+ capacidades? ligadas?/,
    );

    await page
      .getByTestId("tool-picker")
      .screenshot({ path: path.join(EVIDENCIA, "w1-capacidades-por-jornada.png") });
  });

  test("ligar uma jornada NÃO dá ao agente o direito de mandar WhatsApp", async ({ page }) => {
    await abrirConfiguracao(page);

    const antes = await consumo(page);
    expect(antes).toMatch(new RegExp(`de ${TETO_TOOLS_POR_AGENTE}$`));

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

    // Libera a vaga desligando uma capacidade que o seed tinha ligado.
    await page.getByTestId("toggle-avancado").click();
    await page.getByTestId("lista-avancada").waitFor({ state: "visible" });
    await page
      .getByTestId(`capacidade-${TOOLS_DO_SEED[2]}`)
      .locator("input[type=checkbox]")
      .click();
    await page.getByTestId("toggle-avancado").click();

    await page.getByTestId("switch-pacote-atender").click();

    // As capacidades da jornada entraram…
    await expect(page.getByTestId("pacote-atender")).toHaveAttribute(
      "data-estado",
      "ligado",
    );
    await page.getByTestId("toggle-avancado").click();
    await page.getByTestId("lista-avancada").waitFor({ state: "visible" });
    await expect.poll(() => estaMarcada(page, LEITURA), { timeout: 5_000 }).toBe(true);

    // …e a que fala com o cliente de verdade, não — e desde a #528 nem poderia:
    // ela deixou de ser oferecível, por clique ou por pacote.
    expect(await estaMarcada(page, ENVIO)).toBe(false);

    // Sem crítica oferecível não há bloco de crítica. Ele existia porque o envio
    // ERA a crítica do pacote — que o pacote oferecia para o motor descartar.
    await expect(page.getByTestId("criticas-atender")).toHaveCount(0);

    await expect(page.getByTestId(`motivo-nao-marcavel-${ENVIO}`)).toBeVisible();
    await expect(capacidade(page, ENVIO).locator("input[type=checkbox]")).toBeDisabled();

    expect(await consumo(page)).not.toBe(antes);
    await page
      .getByTestId("tool-picker")
      .screenshot({ path: path.join(EVIDENCIA, "w1-pacote-ligado-sem-envio.png") });

    await page.getByTestId("switch-pacote-atender").click();
    await expect.poll(() => estaMarcada(page, ENVIO), { timeout: 5_000 }).toBe(false);
    await expect.poll(() => estaMarcada(page, LEITURA), { timeout: 5_000 }).toBe(false);
  });

  test("o modo avançado revela a ficha e o nome técnico", async ({ page }) => {
    await abrirConfiguracao(page);

    // Antes de abrir, o nome técnico não está na tela do leigo.
    await expect(page.getByTestId("lista-avancada")).toHaveCount(0);

    await page.getByTestId("toggle-avancado").click();
    const lista = page.getByTestId("lista-avancada");
    await expect(lista).toBeVisible();
    await expect(lista).toContainText(ENVIO);
    await expect(lista).toContainText("Send WhatsApp message");
    await expect(lista).toContainText("Effect that can't be undone");

    const alturaDaLista = await lista.evaluate((el) => el.getBoundingClientRect().height);
    expect(alturaDaLista).toBeGreaterThan(200);

    await lista.screenshot({ path: path.join(EVIDENCIA, "w1-modo-avancado.png") });
  });

  test("a escolha sobrevive ao salvar e recarregar", async ({ page }) => {
    await abrirConfiguracao(page);

    // Espera a configuração CARREGAR. Ler o estado antes disso devolve lista
    // vazia, e um teste que compara vazio com vazio passa sem medir nada.
    await expect(page.getByTestId("consumo-teto")).toHaveText(
      `${TOOLS_DO_SEED.length} de ${TETO_TOOLS_POR_AGENTE}`,
    );

    await page.getByTestId("switch-pacote-vender").click();
    await expect(page.getByTestId("pacote-vender")).toHaveAttribute("data-estado", "ligado");
    const consumoDepoisDeLigar = await consumo(page);

    await salvarRascunho(page);

    await page.reload();
    await page.getByTestId("tool-picker").waitFor({ state: "visible" });
    await expect(page.getByTestId("pacote-vender")).toHaveAttribute("data-estado", "ligado");
    expect(await consumo(page)).toBe(consumoDepoisDeLigar);

    seed("seed-e2e-capacidades.ts");
    await page.reload();
    await page.getByTestId("tool-picker").waitFor({ state: "visible" });
    await expect(page.getByTestId("consumo-teto")).toHaveText(
      `${TOOLS_DO_SEED.length} de ${TETO_TOOLS_POR_AGENTE}`,
    );
  });
});

test.describe("Olhar o agente funcionando", () => {
  test.describe.configure({ timeout: 240_000 });

  test("o painel mostra o uso real, e o que fazer com cada número", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto(`/app/ai/agents/${AGENTE}`);
    await page.getByRole("tab", { name: /capacidades/i }).click();

    const painel = page.getByTestId("uso-das-capacidades");
    await painel.waitFor({ state: "visible" });

    await expect(page.getByTestId("uso-total")).toHaveText("6");
    await expect(page.getByTestId("uso-falhas")).toHaveText("2");

    // Ligada e falhando em toda tentativa: o que mais pede decisão.
    const moveu = page.getByTestId("uso-crm_move_lead_stage");
    await expect(moveu).toHaveAttribute("data-sinal", "so_falha");
    await expect(moveu).toContainText(/Todas as 2 tentativas falharam/);

    // Ligada, usada, sem falha.
    const leu = page.getByTestId("uso-crm_get_lead");
    await expect(leu).toHaveAttribute("data-sinal", "saudavel");
    await expect(leu).toContainText("3");

    // Ligada e nunca usada: ocupa vaga e concorre na escolha do agente.
    const nunca = page.getByTestId("uso-crm_list_leads");
    await expect(nunca).toHaveAttribute("data-sinal", "nunca_usada");
    await expect(nunca).toContainText(/nunca usada nos últimos 30 dias/);

    // Usada SEM estar na configuração — e o texto não afirma a causa.
    const buscou = page.getByTestId("uso-crm_search_contacts");
    await expect(buscou).toHaveAttribute("data-sinal", "fora_da_configuracao");
    await expect(buscou).toContainText(/sem ela estar ligada nesta configuração/);
    await expect(buscou).toContainText("desligada");

    // O que pede ação vem primeiro — a ordem é informação, não estética.
    const sinais = await painel.evaluate((el) =>
      [...el.querySelectorAll("[data-sinal]")].map((n) => n.getAttribute("data-sinal")),
    );
    expect(sinais[0]).toBe("so_falha");
    expect(sinais.indexOf("saudavel")).toBe(sinais.length - 1);

    await painel.screenshot({ path: path.join(EVIDENCIA, "w1-uso-das-capacidades.png") });
  });
});
