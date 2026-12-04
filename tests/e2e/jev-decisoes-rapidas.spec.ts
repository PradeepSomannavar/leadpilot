import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import {
  abrirOCartao,
  credsDoJev,
  drenar,
  clicarEEsperarAMudanca,
  escoarAFila,
  esperarMedicaoEmExecucoes,
  esperarNoCartao,
  ligarOJev,
  limparOJev,
  mandarMensagemDoCliente,
  mensagensMedidas,
} from "./helpers/jev";
import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";

const BASE_OF_JEV = process.env.JEV_API_BASE_URL ?? "";
const KEY_OF_DOUBLE = "apikey_e2e_duble_do_jev_0123456789abcdef";
const FILE_OF_CALLS = path.join(os.tmpdir(), `duble-jev-e2e-${process.pid}.json`);
const suffix = String(Date.now()).slice(-6);
const PHRASE_OF_CUSTOMER = `Adorei o atendimento ${suffix}`;
const PHRASE_OF_BEFORE = `Vocês abrem no sábado ${suffix}`;

interface Call {
  metodo: string;
  caminho: string;
  autorizado: boolean;
  corpo: { model?: string; state?: unknown; questions?: Record<string, { type?: string }> } | null;
}

let double: ChildProcess | null = null;
let creds: CredsE2E;
let orgId = "";

function callsToJev(): Call[] {
  if (!fs.existsSync(FILE_OF_CALLS)) return [];
  return (JSON.parse(fs.readFileSync(FILE_OF_CALLS, "utf8")) as Call[]).filter(
    (c) => c.metodo === "POST" && c.caminho === "/v1/systemone",
  );
}

function callOfOurMessage(): Call | undefined {
  return callsToJev().find((c) => String(c.corpo?.state ?? "").includes(PHRASE_OF_CUSTOMER));
}

async function selectorWithoutJev(page: Page): Promise<void> {
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  await expect(page.getByRole("option", { name: /Anthropic/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Jev|TypeSafe/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
}

test.describe("Jev — quick decisions, on screen", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeAll(async () => {
    let target: URL;
    try {
      target = new URL(BASE_OF_JEV);
    } catch {
      throw new Error(
        "JEV_API_BASE_URL ausente no ambiente do teste. Rode `pnpm e2e:env` — sem ela o servidor " +
          "sob teste falaria com a TypeSafe AI de verdade, e esta spec mediria o vazio.",
      );
    }
    expect(target.hostname, "o Jev da suíte tem de apontar para o dublê local").toBe("127.0.0.1");

    fs.rmSync(FILE_OF_CALLS, { force: true });
    double = spawn(process.execPath, ["scripts/duble-jev-e2e.mjs"], {
      env: {
        ...process.env,
        DUBLE_JEV_PORTA: target.port,
        DUBLE_JEV_HOST: target.hostname,
        DUBLE_JEV_CHAVE: KEY_OF_DOUBLE,
        DUBLE_JEV_ARQUIVO: FILE_OF_CALLS,
      },
      stdio: "inherit",
    });
    await expect
      .poll(
        async () => {
          try {
            const r = await fetch(`${BASE_OF_JEV}/__duble/saude`);
            return ((await r.json()) as { arquivo?: string }).arquivo ?? null;
          } catch {
            return null;
          }
        },
        { timeout: 15_000, message: "o dublê do Jev não subiu (porta ocupada?)" },
      )
      .toBe(FILE_OF_CALLS);

    creds = lerCreds();
  });

  test.afterAll(async () => {
    double?.kill("SIGTERM");
    fs.rmSync(FILE_OF_CALLS, { force: true });
    if (orgId) await limparOJev(orgId);
  });

  test("[P1] the admin finds Jev, calls, and the first message is measured by him", async ({ page }) => {
    creds = await loginComoAdmin(page, creds);
    orgId = credsDoJev().orgId;
    await limparOJev(orgId);

    await test.step("find Jev through the search, and Providers through the menu", async () => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByRole("combobox").fill("jev");
      await page.getByRole("option", { name: /Provedores/ }).click();
      await page.waitForURL(/\/app\/ai\/providers/);
      await expect(page.getByTestId("cartao-do-jev")).toBeVisible({ timeout: 30_000 });

      await page.goto("/app/ai");
      await page.getByRole("link", { name: /Provedores/ }).first().click();
      await page.waitForURL(/\/app\/ai\/providers/);
    });

    await test.step("without a key: paste Jev's key onto the card itself, and the test passes", async () => {
      const card = await abrirOCartao(page);
      await expect(card).toHaveAttribute("data-estado", "sem_chave");
      await expect(card.getByRole("link", { name: "Get the key from TypeSafe" })).toHaveAttribute(
        "href",
        /console\.typesafe\.ai/,
      );
      await card.getByRole("button", { name: "Paste the key" }).click();
      await expect(page.locator("#cred-key")).toHaveAttribute("placeholder", "apikey_…");
      await page.locator("#cred-key").fill(KEY_OF_DOUBLE);
      const [created] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().endsWith("/api/v1/ai/credentials") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: /salvar e validar/i }).click(),
      ]);
      expect(created.status(), "a chave não foi cadastrada").toBe(201);
      await expect(page.getByRole("dialog")).toBeHidden();
      await esperarNoCartao(page, ["pronto"]);
      await expect(card.getByTestId("jev-chave-conferida")).toBeVisible();
      const ofTeste = JSON.parse(fs.readFileSync(FILE_OF_CALLS, "utf8")) as Call[];
      expect(ofTeste.some((c) => c.caminho === "/v1/models" && c.autorizado)).toBe(true);
    });

    await test.step("with the key validated and Jev turned off, a message arrives and nothing comes out (D6)", async () => {
      await mandarMensagemDoCliente(page, `Bom dia! ${PHRASE_OF_BEFORE}?`, suffix, 1);
      await escoarAFila(page);
      expect(callsToJev(), "o Jev foi chamado antes de alguém ligá-lo").toEqual([]);
    });

    const before = await test.step("turn it on, with acceptance of shipping to the USA", async () => {
      await ligarOJev(page);
      return mensagensMedidas(page);
    });

    await test.step("the customer's message arrives via WhatsApp and Jev measures it", async () => {
      await mandarMensagemDoCliente(
        page,
        `Oi! Meu telefone é (11) 98765-4321 e o e-mail cliente.jev@exemplo.com.br. ${PHRASE_OF_CUSTOMER}!`,
        suffix,
        2,
      );
      await expect(async () => {
        await drenar(page);
        expect(callOfOurMessage(), "o dublê ainda não recebeu a pergunta do clima").toBeDefined();
      }).toPass({ timeout: 90_000, intervals: [2_000, 3_000, 5_000] });

      const call = callOfOurMessage()!;
      expect(call.autorizado, "o servidor não mandou a chave que o admin colou").toBe(true);
      expect(call.corpo?.model).toBe("jev-1.13.0");
      expect(call.corpo?.questions?.["clima"]?.type).toBe("score");
      const state = String(call.corpo?.state ?? "");
      expect(state.startsWith("Oi! Meu telefone é"), "o estado não é a mensagem, ou é mais que ela").toBe(true);
      expect(state, "o Jev recebeu o histórico da conversa, não só a última mensagem").not.toContain(
        PHRASE_OF_BEFORE,
      );
      expect(state).toContain("[PHONE]");
      expect(state).toContain("[EMAIL]");
      expect(state).not.toContain("98765-4321");
      expect(state).not.toContain("cliente.jev@");
    });

    await test.step("Executions shows the measurement with Jev's name", async () => {
      await esperarMedicaoEmExecucoes(page, /typesafe\/jev-1\.13\.0/);
      await page.screenshot({ path: "evidence/jev/execucoes-so-o-jev.png", fullPage: true });
    });

    await test.step("the card tells the measured message", async () => {
      await expect(async () => {
        expect(await mensagensMedidas(page)).toBeGreaterThanOrEqual(before + 1);
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000, 3_000] });
      await page.screenshot({ path: "evidence/jev/cartao-decidindo.png", fullPage: true });
    });

    await test.step("turnstiles: Jev is not chooseable as a chatting AI", async () => {
      await abrirOCartao(page);
      await page.getByTestId("padrao-provider").click();
      await selectorWithoutJev(page);

      await page.click('[data-testid="avancado-entender"]');
      await expect(page.getByTestId("jev-no-ponto-sentiment_classify")).toContainText(/O Jev mede/);
      await page.getByTestId("provider-sentiment_classify").click();
      await selectorWithoutJev(page);

      await page.goto("/app/ai/agents/new");
      await page.locator("#provider").click();
      await selectorWithoutJev(page);
    });

    await test.step("switching off returns to the state before, and the acceptance is registered", async () => {
      const card = await abrirOCartao(page);
      await clicarEEsperarAMudanca(page, card.getByRole("button", { name: "Turn off" }));
      await esperarNoCartao(page, ["pronto"]);
      const ready = await abrirOCartao(page);
      await expect(ready).toHaveAttribute("data-estado", "pronto");
      await expect(ready.locator("#jev-aceite")).toHaveCount(0);
      await expect(ready).toContainText("Sending accepted by the company on");
    });
  });
});
