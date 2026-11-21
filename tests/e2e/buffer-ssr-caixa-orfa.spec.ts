import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { caixasSemRevelador, REVELADOR_DE_CAIXA } from "./helpers/caixa-ssr";
import { instalarInstrumento } from "./helpers/instrumento-da-pagina";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const TELA = "/app/settings/atendimento";

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function lerCreds(): Creds {
  const precisa = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (precisa()) execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

/** Mesmo caminho das irmãs (`distribuicao-atendimento`, `agenda-portao-de-hidratacao`). */
async function entrar(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

interface EstadoDoSsr {
  /** Caixas de revelação ainda no documento (`<div hidden id="S:N">`). */
  staged: string[];
  /** Caixas cujo id NÃO aparece em nenhum `$RC`/`$RR`/`$RS` do documento. */
  stagedSemRevelador: string[];
  /** Quantas cópias do testid alvo existem — 2 é o sintoma da issue. */
  alvo: number;
  /** Quantos scripts do documento carregam `$RC(`, `$RR(` ou `$RS(`. */
  scriptsReveladores: number;
}

/** O estado da caixa, lido do DOM como ele está — sem esperar, sem interferir. */
async function medirEstado(pagina: Page): Promise<EstadoDoSsr> {
  const { staged, reveladores, alvo } = await pagina.evaluate((fonte) => {
    const revelador = new RegExp(fonte);
    return {
      staged: Array.from(document.querySelectorAll('div[hidden][id^="S:"]'), (el) => el.id),
      // Só os scripts reveladores saem do navegador: o payload RSC é grande.
      reveladores: Array.from(document.scripts, (s) => s.textContent ?? "").filter((t) => revelador.test(t)),
      alvo: document.querySelectorAll('[data-testid="opcao-modo-manual"]').length,
    };
  }, REVELADOR_DE_CAIXA.source);
  return {
    staged,
    stagedSemRevelador: caixasSemRevelador(staged, reveladores),
    alvo,
    scriptsReveladores: reveladores.length,
  };
}

test.describe("a caixa do streaming SSR não fica órfã (issue #1374)", () => {
  test("sem JavaScript: o servidor manda UM, e toda caixa S:N vem com o seu revelador", async ({ page, context, browser }, testInfo) => {
    const creds = lerCreds();
    // O login É JavaScript (formulário que autentica); o estado dele é que
    // viaja para o contexto sem JS — a navegação medida é a da issue.
    await entrar(page, creds.users.manager!.email, creds.password);
    const estado = await context.storageState();

    // dispensa-da-espera: contexto SEM JavaScript — os reveladores do streaming não rodam, a caixa `S:` nunca fecharia e a espera estouraria o teto; este caso mede justamente essa caixa.
    const semJs = await browser.newContext({
      javaScriptEnabled: false,
      storageState: estado,
      baseURL: testInfo.project.use.baseURL as string | undefined,
    });
    try {
      const pagina = await semJs.newPage();
      const instrumento = instalarInstrumento(pagina);
      try {
        await pagina.goto(TELA);
        const estadoSsr = await medirEstado(pagina);

        await testInfo.attach("estado-ssr-sem-js", {
          body: JSON.stringify(estadoSsr, null, 2),
          contentType: "application/json",
        });
        await testInfo.attach("instrumento-da-pagina-sem-js", {
          body: JSON.stringify({ erros: instrumento.erros, console: instrumento.console }, null, 2),
          contentType: "application/json",
        });

        expect(
          estadoSsr.alvo,
          "o servidor mandou DOIS o testid alvo sem nenhum script ter rodado — " +
            "é o ramo '2 sem JS → o servidor mandou dois' do experimento da issue #1374: " +
            `estados medidos: ${JSON.stringify(estadoSsr)}`,
        ).toBeLessThanOrEqual(1);
        expect(
          estadoSsr.stagedSemRevelador,
          "caixa S:N SEM revelador ($RC/$RR/$RS) no documento — o invariante quebrado da issue #1374: " +
            "a caixa nunca seria revelada nem drenada. Caixas e reveladores medidos: " +
            `${JSON.stringify({ staged: estadoSsr.staged, scriptsReveladores: estadoSsr.scriptsReveladores })}`,
        ).toEqual([]);
        expect(
          instrumento.erros,
          "pageerror com JavaScript DESLIGADO — nenhum script da página rodou, " +
            "então este erro não vem da página medida: " + JSON.stringify(instrumento.erros),
        ).toEqual([]);
      } finally {
        instrumento.encerrar();
        await pagina.close();
      }
    } finally {
      await semJs.close();
    }
  });

  test("com JavaScript: a caixa drenou — nenhuma sobra e o testid alvo casa UM", async ({ page }, testInfo) => {
    const creds = lerCreds();
    const instrumento = instalarInstrumento(page);
    try {
      await entrar(page, creds.users.manager!.email, creds.password);
      await page.goto(TELA);
      await page.getByTestId("opcao-modo-manual").first().waitFor({ timeout: 30_000 });
      const estadoSsr = await medirEstado(page);

      await testInfo.attach("estado-ssr-com-js", {
        body: JSON.stringify(estadoSsr, null, 2),
        contentType: "application/json",
      });
      await testInfo.attach("instrumento-da-pagina-com-js", {
        body: JSON.stringify({ erros: instrumento.erros, console: instrumento.console }, null, 2),
        contentType: "application/json",
      });

      expect(
        estadoSsr.staged,
        "caixa <div hidden id=\"S:N\"> sobrou depois da carga — ela ficaria órfã no " +
          `<body> para sempre, com uma cópia da página dentro (issue #1374). Estado: ` +
          `${JSON.stringify(estadoSsr)}`,
      ).toEqual([]);
      expect(
        estadoSsr.alvo,
        "o testid alvo casa MAIS DE UM — é exatamente o sintoma da issue #1374 " +
          "(todo getByTestId casa dois). Estado: " + JSON.stringify(estadoSsr),
      ).toBe(1);
    } finally {
      instrumento.encerrar();
    }
  });
});
