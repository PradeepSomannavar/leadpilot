import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";

import { test, expect, type Page, type Request } from "./helpers/test";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();
const RULE_NAME = `E2E Designer ${Date.now()}`;
const TAG = "designer-e2e";
const TITULO = "Ligar para {{contact.name}}";

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function choose(page: Page, label: string, option: string | RegExp): Promise<void> {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

const isRule = (metodo: string) => (r: Request) =>
  r.url().includes("/api/v1/automation-rules") && r.method() === metodo;

async function measureCanvas(page: Page, state: string) {
  const measurement = await page.getByTestId("designer-canvas").evaluate((el) => {
    const container = el as HTMLElement;
    const box = document.querySelector<HTMLElement>('[data-testid="caixa-gatilho"]');
    const retanguloOfBox = box === null ? null : box.getBoundingClientRect();
    const centro =
      retanguloOfBox && retanguloOfBox.width > 0 && retanguloOfBox.height > 0
        ? document.elementFromPoint(
            retanguloOfBox.left + retanguloOfBox.width / 2,
            retanguloOfBox.top + retanguloOfBox.height / 2,
          )
        : null;
    const retanguloOfPanel = document.querySelector<HTMLElement>('[data-testid="designer-painel"]')?.getBoundingClientRect();
    const describe = (target: Element): string => {
      const classValue =
        typeof target.className === "string" && target.className.trim() !== ""
          ? `.${target.className.trim().split(/\s+/).slice(0, 2).join(".")}`
          : "";
      const style = getComputedStyle(target);
      const testid = target.getAttribute("data-testid");
      return `${target.tagName.toLowerCase()}${classValue}${testid === null ? "" : `[${testid}]`}(z=${style.zIndex},pe=${style.pointerEvents})`;
    };
    const centroOfBox =
      retanguloOfBox === null
        ? null
        : { x: retanguloOfBox.left + retanguloOfBox.width / 2, y: retanguloOfBox.top + retanguloOfBox.height / 2 };
    const inOfBox = box?.closest<HTMLElement>(".react-flow__node") ?? null;
    return {
      alturaDoCanvas: Math.round(container.getBoundingClientRect().height),
      larguraDoCanvas: Math.round(container.getBoundingClientRect().width),
      alturaDaLinha: Math.round(container.parentElement?.getBoundingClientRect().height ?? -1),
      alturaDaColuna: Math.round(container.parentElement?.parentElement?.getBoundingClientRect().height ?? -1),
      alturaDaCaixa: retanguloOfBox ? Math.round(retanguloOfBox.height) : -1,
      caixasNoDom: document.querySelectorAll(".react-flow__node").length,
      cliqueChegaNaCaixa: centro !== null && box !== null && box.contains(centro),
      quemRecebeOClique:
        centro === null
          ? "ninguém (a caixa não tem área na tela)"
          : box !== null && box.contains(centro)
            ? "a caixa do gatilho"
            : `${centro.tagName.toLowerCase()}[data-testid=${centro.getAttribute("data-testid") ?? "-"}]`,
      camadasNoCentro:
        centroOfBox === null ? [] : document.elementsFromPoint(centroOfBox.x, centroOfBox.y).slice(0, 4).map(describe),
      estiloDoNoDaCaixa: inOfBox === null ? "-" : (inOfBox.getAttribute("style") ?? "-"),
      painelLateralNaTela: retanguloOfPanel !== undefined && retanguloOfPanel.width > 0,
      painelLateralLargura: Math.round(retanguloOfPanel?.width ?? 0),
    };
  });
  return { estado: state, ...measurement };
}

async function waitCanvasPintar(page: Page): Promise<void> {
  await expect(page.getByTestId("caixa-gatilho")).toBeVisible();
  await page.evaluate(
    () => new Promise<void>((resolves) => requestAnimationFrame(() => requestAnimationFrame(() => resolves()))),
  );
}

function summaryOfMeasurement(m: Awaited<ReturnType<typeof measureCanvas>>): string {
  return (
    `[${m.estado}] canvas=${m.alturaDoCanvas}x${m.larguraDoCanvas}px · linha=${m.alturaDaLinha}px · coluna=${m.alturaDaColuna}px` +
    ` · caixa do gatilho=${m.alturaDaCaixa}px · caixas no DOM=${m.caixasNoDom}` +
    ` · clique no gatilho=chega na caixa? ${m.cliqueChegaNaCaixa} (quem recebe: ${m.quemRecebeOClique})` +
    (m.cliqueChegaNaCaixa ? "" : ` · camadas no centro=${m.camadasNoCentro.join(" > ") || "-"} · estilo do nó=${m.estiloDoNoDaCaixa}`) +
    ` · painel lateral=${m.painelLateralNaTela ? "na tela" : "fora"}/${m.painelLateralLargura}px`
  );
}

test.describe("automation designer", () => {
  test.setTimeout(120_000);
  test.use({ actionTimeout: 15_000 });

  test("mounts it on the canvas, saves the same rule as the editor in a list and saving without touching it doesn't change anything", async ({ page }) => {
    let ruleId: string | undefined;
    try {
      await login(page, creds.users.manager!.email);

      await page.goto(`${APP_URL}/app/webhooks?aba=automacoes`);
      await page.getByRole("link", { name: "Build in the designer" }).first().click();
      await page.waitForURL(/\/app\/webhooks\/automacoes\/nova$/);
      await expect(page.getByTestId("caixa-gatilho")).toBeVisible();

      await page.getByRole("textbox", { name: "Automation name" }).fill(RULE_NAME);

      await page.getByTestId("caixa-gatilho").click();
      await choose(page, "What triggers the automation", "When a deal is won");
      await expect(page.getByTestId("paleta-create_or_move_lead")).toBeEnabled();
      await expect(page.getByTestId("paleta-assign_owner")).toBeDisabled();
      await choose(page, "What triggers the automation", "When a deal is lost");
      await expect(page.getByTestId("paleta-create_or_move_lead")).toBeDisabled();
      await expect(page.getByTestId("paleta-assign_owner")).toBeDisabled();
      await choose(page, "What triggers the automation", "When a lead gets a tag");
      await expect(page.getByTestId("paleta-assign_owner")).toBeEnabled();

      await page.getByTestId("paleta-add_tag").click();
      await expect(page.getByTestId("caixa-acao-1")).toBeVisible();
      await page.getByPlaceholder("welcome, new-lead").fill(TAG);

      await page.getByTestId("paleta-create_task").click();
      await expect(page.getByTestId("caixa-acao-2")).toBeVisible();
      await page.getByPlaceholder("Call {{contact.name}} about {{lead.title}}").fill(TITULO);

      const [creation] = await Promise.all([
        page.waitForRequest(isRule("POST")),
        page.getByTestId("designer-salvar").click(),
      ]);
      const body = creation.postDataJSON() as Record<string, unknown>;
      expect(body).toEqual({
        name: RULE_NAME,
        trigger_event: "lead.tag_added",
        conditions: [],
        actions: [
          { type: "add_tag", config: { tags: [TAG] } },
          { type: "create_task", config: { titulo: TITULO, vence_em_dias: 1, atribuir_a: "dono_do_lead", prioridade: "medium" } },
        ],
        trigger_config: {},
      });
      const response = await creation.response();
      expect(response?.ok()).toBeTruthy();
      ruleId = ((await response!.json()) as { data: { id: string } }).data.id;
      await page.waitForURL(new RegExp(`/app/webhooks/automacoes/${ruleId}$`));
      await expect(page.getByText("Paused").first()).toBeVisible();

      await page.goto(`${APP_URL}/app/webhooks?aba=automacoes`);
      const card = page
        .getByText(RULE_NAME, { exact: true })
        .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]");
      await card.getByRole("button", { name: "Edit automation" }).click();
      const gaveta = page.getByRole("dialog");
      await expect(gaveta.locator("#rule-name")).toHaveValue(RULE_NAME);
      const actions = gaveta.locator("p.font-medium.text-text");
      await expect(actions.nth(0)).toHaveText("Add tag");
      await expect(actions.nth(1)).toHaveText("Create internal task (no message to the client)");
      await page.keyboard.press("Escape");

      await card.getByRole("link", { name: "Open in the designer" }).click();
      await page.waitForURL(new RegExp(`/app/webhooks/automacoes/${ruleId}$`));
      await expect(page.getByTestId("caixa-acao-2")).toBeVisible();
      await expect(page.getByTestId("designer-alteracoes")).toHaveCount(0);
      const [withoutStir] = await Promise.all([
        page.waitForRequest(isRule("PATCH")),
        page.getByTestId("designer-salvar").click(),
      ]);
      const { id: idLocal, ...returned } = withoutStir.postDataJSON() as Record<string, unknown>;
      expect(returned).toEqual(body);

      await page.getByTestId("caixa-acao-2").click();
      await page.getByTestId("paleta-send_whatsapp_message").click();
      await expect(page.getByTestId("caixa-acao-3")).toBeVisible();
      let patchAfter = false;
      page.on("request", (r) => {
        if (isRule("PATCH")(r)) patchAfter = true;
      });
      await page.getByTestId("designer-salvar").click();
      await expect(page.getByTestId("caixa-acao-3-problema")).toContainText("Choose the WhatsApp number.");
      expect(patchAfter, "uma regra recusada pelo desenho não pode chegar à API").toBe(false);
    } finally {
      if (ruleId) await page.request.delete(`${APP_URL}/api/v1/automation-rules/${ruleId}`);
    }
  });

  test("the canvas measures height and the click on the trigger reaches the box", async ({ page }) => {
    await login(page, creds.users.manager!.email);

    await page.goto(`${APP_URL}/app/webhooks?aba=automacoes`);
    await page.getByRole("link", { name: "Build in the designer" }).first().click();
    await page.waitForURL(/\/app\/webhooks\/automacoes\/nova$/);

    await expect(page.getByTestId("designer-canvas")).toBeAttached();

    const errorsOfWait: string[] = [];
    try {
      await waitCanvasPintar(page);
    } catch (error) {
      errorsOfWait.push((error as Error).message.split("\n").slice(0, 2).join(" | "));
    }

    const errorsOfClick: string[] = [];
    const clickInTrigger = async (round: string): Promise<void> => {
      try {
        await page.getByTestId("caixa-gatilho").click({ timeout: 5_000 });
      } catch (error) {
        errorsOfClick.push(`${round}: ${(error as Error).message.split("\n").slice(0, 3).join(" | ")}`);
      }
    };

    const withoutSelection = await measureCanvas(page, "casca de hoje · sem nada selecionado");

    await clickInTrigger("casca de hoje");
    const panelOfTriggerOpen = await page.getByRole("combobox", { name: "What triggers the automation" }).isVisible();
    const withTrigger = await measureCanvas(
      page,
      panelOfTriggerOpen ? "casca de hoje · com o gatilho selecionado" : "casca de hoje · com o gatilho selecionado (o clique NÃO abriu o painel)",
    );

    await page.addStyleTag({ content: "main > div { height: auto !important; }" });
    await clickInTrigger("hospedeiro sem altura definida");
    const withoutHeightDefined = await measureCanvas(page, "hospedeiro sem altura definida · com o gatilho selecionado");

    for (const measurement of [withoutSelection, withTrigger, withoutHeightDefined]) {
      const summary = summaryOfMeasurement(measurement);
      console.info(`[#3153] ${summary}`);
      expect.soft(measurement.alturaDoCanvas, `o container do canvas mede 0 px de altura — canvas em branco. ${summary}`).toBeGreaterThan(0);
      expect.soft(measurement.alturaDaCaixa, `a caixa do gatilho não tem área na tela. ${summary}`).toBeGreaterThan(0);
      expect.soft(measurement.caixasNoDom, `as caixas do desenho não estão no DOM. ${summary}`).toBeGreaterThan(0);
      expect.soft(measurement.cliqueChegaNaCaixa, `o clique no meio da caixa do gatilho é interceptado. ${summary}`).toBe(true);
      expect.soft(
        Math.abs(measurement.alturaDoCanvas - measurement.alturaDaLinha) <= 2,
        `o canvas tem de esticar até a altura da linha flex que o contém. ${summary}`,
      ).toBe(true);
    }
    expect.soft(errorsOfClick, `o clique do usuário na caixa do gatilho não chegou à caixa: ${errorsOfClick.join(" ;; ")}`).toEqual([]);
    expect.soft(errorsOfWait, `o canvas não ficou pronto para o clique: ${errorsOfWait.join(" ;; ")}`).toEqual([]);
    expect.soft(panelOfTriggerOpen, "o clique na caixa do gatilho tinha de abrir o formulário do gatilho no painel.").toBe(true);
  });
});
