import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

import { test, expect, esperarARevelacaoNasCargas, type Browser, type Page } from "./helpers/test";

import { loginComoAdmin, lerCreds, type CredsE2E } from "./helpers/login-admin";

import { CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA } from "@/lib/ai/guardrails/lista-de-conferencia";
let creds: CredsE2E = lerCreds();

test.use({ locale: "pt-BR" });

// Mesmo orçamento dos vizinhos: o login pode disparar uma re-semeadura de
// credenciais quando outra sessão rotaciona o fator TOTP deste banco.
test.describe.configure({ timeout: 240_000 });

test.beforeAll(() => {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-capacidades.ts"], { stdio: "inherit" });
  creds = lerCreds();
});

test.describe.configure({ mode: "serial" });

let pagina: Page;

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  const contexto = await browser.newContext({ locale: "pt-BR" });
  contexto.on("page", esperarARevelacaoNasCargas);
  pagina = await contexto.newPage();
  creds = await loginComoAdmin(pagina, creds);
});

test.afterAll(async () => {
  await pagina?.context().close();
});

function agenteDeTeste(): string {
  const id = creds.capacidades?.agent_id;
  if (id === undefined || id === "") {
    throw new Error(
      "`.e2e-creds.json` sem `capacidades.agent_id` — o beforeAll deveria ter semeado. " +
        "Rode `pnpm exec tsx scripts/seed-e2e-capacidades.ts` com o ambiente do e2e.",
    );
  }
  return id;
}

/** Abre o agente semeado e vai para a aba do papel que organiza o sistema. */
async function abrirAbaDoOperador(): Promise<void> {
  await pagina.goto(`/app/ai/agents/${agenteDeTeste()}`);

  const caixasPendentes = await pagina.evaluate(
    () => document.querySelectorAll('div[hidden][id^="S:"]').length,
  );
  expect(
    caixasPendentes,
    "a caixa do streaming SSR sobrou depois do goto — a espera da revelação não valeu",
  ).toBe(0);

  await pagina.getByTestId("papel-operacao").click();
}

test.describe("A aba do papel que organiza o sistema", () => {
  test("os TRÊS papéis aparecem, e os nomes dizem o que cada um faz", async () => {
    await pagina.goto(`/app/ai/agents/${agenteDeTeste()}`);

    await expect(pagina.getByTestId("papel-conversa")).toHaveText(/conversa com o cliente/i);
    await expect(pagina.getByTestId("papel-operacao")).toHaveText(/organiza o sistema/i);
    // O TERCEIRO. O épico se chama "os três papéis" e foi entregue com dois na
    // tela — a cadeia de conferências rodava e ninguém que configura sabia.
    await expect(pagina.getByTestId("papel-seguranca")).toHaveText(/confere antes de enviar/i);
  });

  test("o papel que confere mostra a lista inteira, aberta, e sem interruptor decorativo", async () => {
    await pagina.goto(`/app/ai/agents/${agenteDeTeste()}`);
    await pagina.getByTestId("papel-seguranca").click();

    const painel = pagina.getByTestId("painel-de-seguranca");
    await expect(painel).toBeVisible();

    const altura = await painel.evaluate((el) => el.getBoundingClientRect().height);
    expect(altura, "o painel está no DOM e não ocupa espaço na tela").toBeGreaterThan(100);

    const itens = painel.locator('[data-testid^="item-conferencia-"]');
    await expect(itens).toHaveCount([...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].length);

    const comEscolha = [...CONFERENCIAS_DE_SAIDA, CONFERENCIA_DE_ENTRADA].filter((c) => c.escolha !== null);
    expect(
      comEscolha.filter((c) => c.escolha?.consultaModelo).length,
      "as camadas pagas (que consultam modelo) continuam sendo duas",
    ).toBe(2);
    await expect(painel.locator('[data-testid^="conferencia-"][role="switch"]')).toHaveCount(comEscolha.length);

    const CARTOES_DECLARADOS = ["ajustes-de-estilo"];
    const soltos = await painel.evaluate(
      (el, cartoes) =>
        Array.from(el.querySelectorAll('[role="switch"]'))
          // O rótulo é do PRÓPRIO interruptor, nunca de um ancestral: a primeira
          // versão desta linha perguntava pelo `closest`, e aí um interruptor
          // embrulhado num cartão `conferencia-*` sem carregar o rótulo escapava
          // das DUAS asserções — nem contava como conferência, nem aparecia como
          // solto. Medido em bancada antes de entrar.
          .filter((s) => !s.getAttribute("data-testid")?.startsWith("conferencia-"))
          .filter((s) => !cartoes.some((c) => s.closest(`[data-testid="${c}"]`)))
          .map((s) => s.getAttribute("data-testid") ?? s.outerHTML.slice(0, 80)),
      CARTOES_DECLARADOS,
    );
    expect(soltos, "interruptor no painel de segurança sem categoria declarada").toEqual([]);

    const registro = painel.getByTestId("item-conferencia-registro_sem_efeito");
    await expect(registro).toBeVisible();
    await expect(registro.getByText("Conferir a escrita antes de afirmar registro", { exact: true })).toBeVisible();
    await expect(registro).toContainText("nenhuma escrita neste turno");
    const fixa = registro.getByTestId("conferencia-registro_sem_efeito-fixa");
    await expect(fixa).toBeVisible();
    await expect(fixa).toContainText("This can't be turned off.");
    await expect(fixa).toContainText("Regra fixa, sem custo.");
    await expect(registro.getByRole("switch")).toHaveCount(0);
    mkdirSync("evidence/registro-no-envio", { recursive: true });
    await registro.screenshot({ path: "evidence/registro-no-envio/linha-fixa.png" });
  });

  test("desligado, a tela diz o que CONTINUA acontecendo — não só o que para", async () => {
    await abrirAbaDoOperador();

    const aviso = pagina.getByTestId("operador-consequencia");
    await expect(aviso).toBeVisible();
    await expect(aviso).toContainText(/continua atendendo/i);
    await expect(aviso).toContainText(/registrado sozinho/i);
    await expect(aviso).toContainText(/decidir sobre a operação/i);
  });

  test("desligado, não oferece configuração que não vai valer", async () => {
    await abrirAbaDoOperador();
    // Convidar alguém a escolher capacidades de um papel desligado produz a
    // conclusão de que o produto quebrou quando nada acontece.
    await expect(pagina.getByTestId("operador-capacidades")).toBeHidden();
  });

  test("ligar revela as escolhas do papel, e elas são SÓ dele", async () => {
    await abrirAbaDoOperador();
    await pagina.getByTestId("operador-liga").click();

    await expect(pagina.getByTestId("operador-capacidades")).toBeVisible();
    // A frase que impede o modelo mental errado: esta lista não é a mesma da
    // aba de conversa.
    await expect(pagina.getByText(/só deste papel/i)).toBeVisible();
    // Sem nada marcado, o papel ainda tem função — e a tela diz qual, senão o
    // usuário liga, não marca nada e conclui que quebrou.
    await expect(pagina.getByTestId("operador-sem-capacidade")).toContainText(/prometer algo/i);
  });

  test("a escolha SOBREVIVE ao recarregar — o caso que pega o campo perdido no meio do caminho", async () => {
    await abrirAbaDoOperador();

    // Estado inicial: desligado (default do banco — migration não liga sozinha
    // um papel que gasta modelo na chave do self-hoster).
    await expect(pagina.getByTestId("operador-consequencia")).toBeVisible();

    await pagina.getByTestId("operador-liga").click();
    await expect(pagina.getByTestId("operador-capacidades")).toBeVisible();

    await pagina.getByRole("button", { name: /salvar rascunho/i }).click();
    await expect(pagina.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 20_000 });

    await pagina.reload();
    await pagina.getByTestId("papel-operacao").click();

    await expect(
      pagina.getByTestId("operador-capacidades"),
      "o papel voltou desligado depois do refresh — algum ponto do caminho não " +
        "carrega operator_enabled (ver agent-version-columns-drift.test.ts)",
    ).toBeVisible();
    await expect(pagina.getByTestId("operador-consequencia")).toBeHidden();
  });

  test("o modelo do papel volta a herdar, e isso também sobrevive ao refresh", async () => {
    await abrirAbaDoOperador();
    await pagina.getByTestId("operador-liga").click();

    // Com o papel recém-ligado e sem modelo escolhido, o caminho de volta não
    // faz sentido — não há para onde voltar.
    await expect(pagina.getByTestId("operador-modelo-herdar")).toBeHidden();

    await pagina.getByRole("button", { name: /salvar rascunho/i }).click();
    await expect(pagina.getByText(/rascunho v\d+ salvo/i)).toBeVisible({ timeout: 20_000 });

    await pagina.reload();
    await pagina.getByTestId("papel-operacao").click();
    await expect(pagina.getByTestId("operador-modelo-herdar")).toBeHidden();
  });

  test("a tela do papel não fala a NOSSA língua", async () => {
    await abrirAbaDoOperador();
    await pagina.getByTestId("operador-liga").click();

    const corpo = (await pagina.locator("main").innerText()).toLowerCase();
    for (const jargao of ["operator_", "tool_ids", "mcp", "payload", "job_queue"]) {
      expect(corpo, `vocabulário interno na tela: ${jargao}`).not.toContain(jargao);
    }
  });
});
