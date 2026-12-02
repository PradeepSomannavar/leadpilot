import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { caixasSemRevelador, REVELADOR_DE_CAIXA } from "./helpers/caixa-ssr";
import { instalarInstrumento } from "./helpers/instrumento-da-pagina";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SCREEN = "/app/settings/atendimento";

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function readCreds(): Creds {
  const needs = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needs()) execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

interface StateOfSsr {
  staged: string[];
  stagedSemRevelador: string[];
  alvo: number;
  scriptsReveladores: number;
}

async function measureState(pageLocal: Page): Promise<StateOfSsr> {
  const { staged, reveladores, alvo: target } = await pageLocal.evaluate((source) => {
    const revelador = new RegExp(source);
    return {
      staged: Array.from(document.querySelectorAll('div[hidden][id^="S:"]'), (el) => el.id),
      reveladores: Array.from(document.scripts, (s) => s.textContent ?? "").filter((t) => revelador.test(t)),
      alvo: document.querySelectorAll('[data-testid="opcao-modo-manual"]').length,
    };
  }, REVELADOR_DE_CAIXA.source);
  return {
    staged,
    stagedSemRevelador: caixasSemRevelador(staged, reveladores),
    alvo: target,
    scriptsReveladores: reveladores.length,
  };
}

test.describe("the SSR streaming box is not orphaned (issue #1374)", () => {
  test("without JavaScript: the server sends ONE, and every S:N box comes with its developer", async ({ page, context, browser }, testInfo) => {
    const creds = readCreds();
    await signIn(page, creds.users.manager!.email, creds.password);
    const state = await context.storageState();


    // dispensa-da-espera: JavaScript is disabled, so streaming reveal scripts cannot close the S: box; this case measures that box.
    const withoutJs = await browser.newContext({
      javaScriptEnabled: false,
      storageState: state,
      baseURL: testInfo.project.use.baseURL as string | undefined,
    });
    try {
      const pageLocal = await withoutJs.newPage();
      const instrument = instalarInstrumento(pageLocal);
      try {
        await pageLocal.goto(SCREEN);
        const stateSsr = await measureState(pageLocal);

        await testInfo.attach("estado-ssr-sem-js", {
          body: JSON.stringify(stateSsr, null, 2),
          contentType: "application/json",
        });
        await testInfo.attach("instrumento-da-pagina-sem-js", {
          body: JSON.stringify({ erros: instrument.erros, console: instrument.console }, null, 2),
          contentType: "application/json",
        });

        expect(
          stateSsr.alvo,
          "o servidor mandou DOIS o testid alvo sem nenhum script ter rodado — " +
            "é o ramo '2 sem JS → o servidor mandou dois' do experimento da issue #1374: " +
            `estados medidos: ${JSON.stringify(stateSsr)}`,
        ).toBeLessThanOrEqual(1);
        expect(
          stateSsr.stagedSemRevelador,
          "caixa S:N SEM revelador ($RC/$RR/$RS) no documento — o invariante quebrado da issue #1374: " +
            "a caixa nunca seria revelada nem drenada. Caixas e reveladores medidos: " +
            `${JSON.stringify({ staged: stateSsr.staged, scriptsReveladores: stateSsr.scriptsReveladores })}`,
        ).toEqual([]);
        expect(
          instrument.erros,
          "pageerror com JavaScript DESLIGADO — nenhum script da página rodou, " +
            "então este erro não vem da página medida: " + JSON.stringify(instrument.erros),
        ).toEqual([]);
      } finally {
        instrument.encerrar();
        await pageLocal.close();
      }
    } finally {
      await withoutJs.close();
    }
  });

  test("with JavaScript: the box is drained — no leftovers and the target testid matches ONE", async ({ page }, testInfo) => {
    const creds = readCreds();
    const instrument = instalarInstrumento(page);
    try {
      await signIn(page, creds.users.manager!.email, creds.password);
      await page.goto(SCREEN);
      await page.getByTestId("opcao-modo-manual").first().waitFor({ timeout: 30_000 });
      const stateSsr = await measureState(page);

      await testInfo.attach("estado-ssr-com-js", {
        body: JSON.stringify(stateSsr, null, 2),
        contentType: "application/json",
      });
      await testInfo.attach("instrumento-da-pagina-com-js", {
        body: JSON.stringify({ erros: instrument.erros, console: instrument.console }, null, 2),
        contentType: "application/json",
      });

      expect(
        stateSsr.staged,
        "caixa <div hidden id=\"S:N\"> sobrou depois da carga — ela ficaria órfã no " +
          `<body> para sempre, com uma cópia da página dentro (issue #1374). Estado: ` +
          `${JSON.stringify(stateSsr)}`,
      ).toEqual([]);
      expect(
        stateSsr.alvo,
        "o testid alvo casa MAIS DE UM — é exatamente o sintoma da issue #1374 " +
          "(todo getByTestId casa dois). Estado: " + JSON.stringify(stateSsr),
      ).toBe(1);
    } finally {
      instrument.encerrar();
    }
  });
});
