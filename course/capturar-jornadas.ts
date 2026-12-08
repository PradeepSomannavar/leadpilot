import { mkdirSync } from "node:fs";
import path from "node:path";
import { chromium, expect, type Page } from "@playwright/test";
import {
  SCREENSHOT_CSS,
  signIn,
  waitForLoad,
  measure,
  blurClickedElement,
  type Capture,
} from "./capturar";
import { requireLocalHttp } from "./seguranca";
import {
  sceneKey,
  readStories,
  recipes,
  HUMAN_ACTION_LABEL,
  requireScreenshotVersion,
  type Story,
  type Recipe,
} from "./receitas-jornadas";
import { testBenchContext, seedScene } from "./semear-jornadas";
import type { Target } from "./licao";
import { navigateCalendarTo } from "./navegar-agenda";
import { screenshotCommit, captureLanguage, outputDirectory, interfaceText } from "./idioma";
import { demoText } from "./espanhol-demonstracao";
import { openRunManifest } from "./manifesto";

export { openRunManifest } from "./manifesto";

type State = Awaited<ReturnType<typeof seedScene>>;

async function show(
  page: Page,
  base: string,
  story: Story,
  recipe: Recipe,
  index: number,
  state: State,
): Promise<Target> {
  const surface = recipe.cenas[index]!.superficie;
  if (["conversa", "nota", "passagem"].includes(surface)) {
    await page.goto(`${base}/app/inbox?filter=all&id=${state.conversa}`);
    await waitForLoad(page);
    await page
      .getByRole("textbox", { name: interfaceText("Search conversations"), exact: true })
      .fill(recipe.pessoa);
    await page.locator(`[data-conversation-id="${state.conversa}"]`).waitFor({ state: "visible" });
    await page
      .getByTestId("message-bubble")
      .filter({ hasText: demoText(recipe.cenas[index]!.mensagem) })
      .first()
      .waitFor({ state: "visible" });
    if (surface === "nota")
      await page
        .getByText(`${recipe.pessoa} · ${demoText(story.cenas[index]!.titulo)}`, {
          exact: false,
        })
        .waitFor({ state: "visible" });
    if (surface === "nota")
      return {
        texto: `${recipe.pessoa} · ${demoText(story.cenas[index]!.titulo)}`,
        exato: false,
      };
    return { css: "div[class~='group/conversa']" };
  }
  if (surface === "agenda") {
    if (!state.inicioCompromisso) throw new Error("cena de agenda sem compromisso semeado");
    await page.goto(`${base}/app/agenda`);
    await waitForLoad(page);
    if (story.id === "clinicas-primeira-consulta" && index === 1) {
      await page.getByTestId(`botao-pessoa-${state.responsavelAgenda}`).click();
      await waitForLoad(page);
    }
    await navigateCalendarTo(
      page,
      state.inicioCompromisso,
      state.fusoCompromisso,
      state.statusCompromisso,
    );
    const row = page.getByTestId(`linha-${state.compromisso}`);
    await row.waitFor({ state: "visible", timeout: 12_000 });
    if (index === 2) {
      await row.getByRole("link").click();
      const detail = page.getByRole("dialog");
      await detail
        .getByRole("heading", { name: state.titulo, exact: true })
        .waitFor({ state: "visible", timeout: 15_000 });
      const start = new Date(state.inicioCompromisso);
      const data = new Intl.DateTimeFormat(captureLanguage(), {
        timeZone: state.fusoCompromisso,
        dateStyle: "medium",
      }).format(start);
      const time = new Intl.DateTimeFormat(captureLanguage(), {
        timeZone: state.fusoCompromisso,
        timeStyle: "short",
        hourCycle: "h23",
      }).format(start);
      await expect(detail.getByTestId("compromisso-horario")).toContainText(data, {
        timeout: 15_000,
      });
      await expect(detail.getByTestId("compromisso-horario")).toContainText(time);
      const status = (
        {
          pending: "Awaiting confirmation",
          confirmed: "Agendado",
          completed: "Attended",
          no_show: "No-show",
          cancelled: "Canceled",
        } as Record<string, string>
      )[state.statusCompromisso];
      if (!status)
        throw new Error(
          `situação de compromisso sem rótulo de captura: ${state.statusCompromisso}`,
        );
      await detail
        .getByText(interfaceText(status), { exact: true })
        .waitFor({ state: "visible" });
      return { role: "dialog" };
    }
    return { testid: `linha-${state.compromisso}` };
  }
  if (surface === "tarefa") {
    await page.goto(`${base}/app/tasks`);
    await waitForLoad(page);
    if (state.tarefaStatus === "done") {
      await page
        .getByRole("combobox")
        .filter({ hasText: interfaceText("Open") })
        .click();
      await page.getByRole("option", { name: interfaceText("Completed"), exact: true }).click();
    }
    const row = page.locator("div.group.rounded-lg").filter({ hasText: state.titulo });
    if (state.tarefaStatus === "done")
      await row
        .getByRole("checkbox", { name: interfaceText("Reopen the task"), exact: true })
        .waitFor({ state: "visible" });
    await row.scrollIntoViewIfNeeded();
    if (index === 2) {
      await row.hover();
      await row
        .getByRole("button", { name: interfaceText("Edit the task"), exact: true })
        .click();
      const form = page.getByRole("dialog", {
        name: interfaceText("Edit task"),
        exact: true,
      });
      await expect(
        form.getByRole("textbox", {
          name: interfaceText("What needs to be done"),
          exact: true,
        }),
      ).toHaveValue(state.titulo);
      await expect(
        form.getByRole("textbox", { name: interfaceText("Details"), exact: true }),
      ).toHaveValue(demoText(story.cenas[index]!.operacao));
      return { role: "dialog" };
    }
    return { css: `div.group.rounded-lg:has-text(${JSON.stringify(state.titulo)})` };
  }
  if (surface === "negocio") {
    await page.goto(`${base}/app/kanban`);
    await waitForLoad(page);
    await page
      .locator("a[data-testid^='abrir-']")
      .filter({ hasText: `${state.empresa} · ${demoText("oportunidades")}` })
      .click();
    const card = page.getByRole("group", {
      name: `${interfaceText("Deal")}: ${state.titulo}`,
      exact: true,
    });
    await card.waitFor({ state: "visible" });
    if (index >= 3) {
      await card.getByRole("button", { name: state.titulo, exact: true }).click();
      const dossier = page.getByRole("dialog", { name: state.titulo, exact: true });
      await dossier
        .getByRole("heading", { name: state.titulo, exact: true })
        .waitFor({ state: "visible" });
      await dossier
        .getByTestId("contato-do-negocio")
        .getByText(recipe.pessoa, { exact: true })
        .waitFor({ state: "visible", timeout: 15_000 });
      return { role: "dialog" };
    }
    return { role: "group", nome: `${interfaceText("Deal")}: ${state.titulo}`, exato: true };
  }
  if (surface === "caso") {
    await page.goto(`${base}/app/ai/cases`);
    await waitForLoad(page);
    await page.getByTestId("case-item").filter({ hasText: state.casoTitulo }).click();
    const detail = page.getByTestId("case-detail");
    await detail
      .getByRole("heading", { name: recipe.pessoa, exact: true })
      .waitFor({ state: "visible", timeout: 15_000 });
    await expect(
      detail.getByRole("link", { name: interfaceText("View conversation"), exact: true }),
    ).toHaveAttribute("href", `/app/inbox/${state.conversa}`);
    await detail
      .getByText(demoText(story.contexto), { exact: true })
      .waitFor({ state: "visible" });
    await detail
      .getByRole("radiogroup", { name: interfaceText("What do you want to do?"), exact: true })
      .waitFor({ state: "visible" });
    const action = recipe.cenas[index]!.acao_humana;
    if (action) {
      await page
        .getByRole("radio")
        .filter({
          has: page.getByText(interfaceText(HUMAN_ACTION_LABEL[action]), { exact: true }),
        })
        .click();
      return { role: "radiogroup", nome: "What do you want to do?" };
    }
    return { testid: "case-detail" };
  }
  if (surface === "fonte-externa") {
    await page.goto(`${base}/app/integracao-dados/de100000-0000-4000-8000-000000000010`);
    await waitForLoad(page);
    await page.getByRole("button", { name: "pedidos", exact: true }).click();
    await page.locator('td > div[title="CT-4729"]').waitFor({ state: "visible", timeout: 15_000 });
    return { css: 'tr:has(td > div[title="CT-4729"])' };
  }
  await page.goto(`${base}/app/integracao-dados`);
  await waitForLoad(page);
  await page.getByRole("button", { name: interfaceText("New connection"), exact: true }).click();
  await page
    .locator("#ext-label")
    .fill(`${state.empresa} · ${demoText("fonte autorizada")}`);
  return { role: "dialog" };
}

async function main() {
  const version = requireScreenshotVersion(process.env.CURSO_VERSAO_FOTOS);
  const language = captureLanguage(),
    output = outputDirectory();
  const base = requireLocalHttp(process.env.CURSO_URL ?? "http://127.0.0.1:3460");
  const stories = readStories().filter(
    (h) => !process.argv[2] || h.id === process.argv[2] || h.id.startsWith(`${process.argv[2]}-`),
  );
  if (!stories.length) throw new Error("filtro sem jornadas");
  mkdirSync(path.join(output, "capturas"), { recursive: true });
  const file = path.join(output, "capturas.json");
  const register = openRunManifest(
    file,
    stories.flatMap((h) => h.cenas.map((c) => sceneKey(h.id, c.id))),
  );
  const ctx = await testBenchContext();
  const browser = await chromium.launch({
    channel: process.env.CURSO_BROWSER_CHANNEL || undefined,
    args: [`--lang=${language}`],
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1.5,
    locale: language,
    timezoneId: "America/Sao_Paulo",
  });
  const pageLocal = await context.newPage();
  try {
    await signIn(pageLocal, "admin", base);
    await expect(pageLocal.locator("html")).toHaveAttribute("lang", language);
    for (const story of stories) {
      const recipe = recipes.find((r) => r.jornada === story.id)!;
      for (const [index, scene] of story.cenas.entries()) {
        const key = sceneKey(story.id, scene.id);
        let phase = "preparar";
        try {
          await register(key, async () => {
            const commit_source = screenshotCommit();
            phase = "semear-cena";
            const state = await seedScene(ctx, story, recipe, index);
            phase = "abrir-superficie";
            const target = await show(pageLocal, base, story, recipe, index, state);
            phase = "aguardar-tela";
            await waitForLoad(pageLocal);
            const drop = JSON.stringify(interfaceText("A connection dropped"));
            const pulseOfConnection = `a[href='/app/connections'] > span[aria-label=${drop}][title=${drop}]`;
            await expect(
              pageLocal.locator(
                `[data-esqueleto]:visible, .animate-pulse:visible:not(${pulseOfConnection}), [aria-busy='true']:visible`,
              ),
            ).toHaveCount(0, { timeout: 15_000 });
            await expect(
              pageLocal.getByText(/^(?:Carregando|Cargando)(?:\b|…|\.{3})/).filter({ visible: true }),
            ).toHaveCount(0, { timeout: 15_000 });
            await pageLocal.addStyleTag({ content: SCREENSHOT_CSS });
            await blurClickedElement(pageLocal);
            await pageLocal.mouse.move(0, 899);
            phase = "medir-alvo";
            const box = await measure(pageLocal, target);
            const photo = `capturas/${key}.jpg`;
            phase = "gravar-foto";
            await pageLocal.screenshot({ path: path.join(output, photo), type: "jpeg", quality: 72 });
            const capture: Capture = {
              foto: photo,
              clicar: null,
              destaques: [{ ...box, rotulo: scene.titulo, tipo: "caixa" }],
              versao: version,
              idioma: language,
              commit_fonte: commit_source,
              capturado_em: new Date().toISOString(),
            };
            return capture;
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          const code = message.match(/"code"\s*:\s*"([A-Z0-9_]{3,12})"/)?.[1];
          const schema = [...message.replaceAll('\\"', '"').matchAll(/\b(column|relation|constraint) "([a-z][a-z0-9_]*)"/g)]
            .map((m) => `${m[1]}=${m[2]}`).join(", ");
          const translation = message.startsWith("texto demonstrativo sem tradução") ? "; traducao-demonstracao-ausente" : "";
          console.error(`FALHA ${key}: ${phase}${code ? `; codigo=${code}` : ""}${schema ? `; ${schema}` : ""}${translation}; confira a imagem de diagnóstico`);
          await pageLocal
            .screenshot({ path: path.join(output, `falha-${key}.jpg`), type: "jpeg", quality: 60 })
            .catch(() => {});
          throw error;
        }
        console.info(`ok ${key}`);
      }
    }
  } finally {
    await context.close();
    await browser.close();
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)
) {
  main().catch(() => {
    console.error(
      "Falha na captura das jornadas; confira a bancada local e recapture as cenas pendentes.",
    );
    process.exitCode = 1;
  });
}
