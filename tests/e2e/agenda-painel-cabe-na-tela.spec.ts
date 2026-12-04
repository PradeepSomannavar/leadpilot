import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { escolherPrimeiroDiaCheio } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 180_000 });

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit", cwd: root });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  return c;
}

async function signIn(page: Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function abrirpanelwithdayChosen(page: Page, nameDotype: string): Promise<void> {
  await page.goto("/app/agenda");
  await page.getByRole("button", { name: /Novo agendamento/i }).click();
  const panel = page.getByTestId("painel-de-marcacao");
  await expect(panel).toBeVisible({ timeout: 20_000 });

  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^${nameDotype}`) }).click();

  await escolherPrimeiroDiaCheio(page);

  const column = page.getByTestId("coluna-de-horarios");
  await expect(column).toHaveAttribute("data-aberta", "true", { timeout: 15_000 });

  await expect(async () => {
    const a = (await column.boundingBox())?.width ?? 0;
    await page.waitForTimeout(120);
    const b = (await column.boundingBox())?.width ?? 0;
    expect(a, "a largura da coluna ainda está mudando").toBe(b);
    expect(b, "a coluna não chegou a abrir").toBeGreaterThan(0);
  }).toPass({ timeout: 10_000 });
}

for (const viewport of [
  { name: "900×800 (empilhado)", width: 900, height: 800 },
  { name: "1024×800 (limiar das 3 colunas)", width: 1024, height: 800 },
  { name: "1280×800 (notebook comum)", width: 1280, height: 800 },
  { name: "1440×900", width: 1440, height: 900 },
  { name: "1920×1080", width: 1920, height: 1080 },
]) {
  test(`the time column fits INSIDE the panel — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const credentialsLocal1 = readcredentials();
    await signIn(page, credentialsLocal1);
    await abrirpanelwithdayChosen(page, credentialsLocal1.agenda!.tipo_nome);

    const panel = page.getByTestId("painel-de-marcacao");
    const horarios = page.getByTestId("coluna-de-horarios");
    const sheet = page.locator('[role="dialog"]').first();

    const cxSheet = await sheet.boundingBox();
    const cxpanel = await panel.boundingBox();
    const cxHorarios = await horarios.boundingBox();
    expect(cxSheet, "o Sheet não tem caixa — o painel não está dentro de um diálogo").not.toBeNull();
    expect(cxpanel, "o painel não tem caixa — ele não renderizou").not.toBeNull();
    expect(cxHorarios, "a coluna de horários não tem caixa").not.toBeNull();
    const sh = cxSheet as { x: number; width: number };
    const p = cxpanel as { x: number; width: number };
    const h = cxHorarios as { x: number; width: number };

    expect(
      p.x + p.width,
      `o painel termina em ${Math.round(p.x + p.width)}px e o Sheet que o hospeda em ` +
        `${Math.round(sh.x + sh.width)}px — ele transborda ${Math.round(p.x + p.width - sh.x - sh.width)}px. ` +
        "O `overflow-hidden` corta sem barra de rolagem: o que passa da borda fica inalcançável.",
    ).toBeLessThanOrEqual(sh.x + sh.width + 1);

    expect(
      h.x + h.width,
      `a coluna de horários vai até ${Math.round(h.x + h.width)}px, fora de uma janela de ` +
        `${viewport.width}px — só ${Math.round(Math.max(0, viewport.width - h.x))}px dela aparecem. ` +
        "É o que o dono do produto viu: a coluna cortada pela borda direita, sem como alcançá-la.",
    ).toBeLessThanOrEqual(viewport.width + 1);

    expect(
      h.width,
      `a coluna cabe mas ficou com ${Math.round(h.width)}px — espremida a ponto de não ` +
        "dar para ler nem clicar num horário",
    ).toBeGreaterThan(100);
  });
}

test("the schedule list ROLLS, and the latest schedule is reachable — 1280×700", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await abrirpanelwithdayChosen(page, credentialsLocal1.agenda!.tipo_nome);

  const list = page.getByTestId("lista-de-horarios");
  await expect(list).toBeVisible({ timeout: 15_000 });
  const horarios = page.locator('[data-testid^="horario-"]');
  const n = await horarios.count();

  const topDalist = (await list.boundingBox())?.y ?? 0;
  const heightDawindow = page.viewportSize()?.height ?? 0;
  const spaceQueremainder = heightDawindow - topDalist;
  expect(
    n * 50,
    `${n} horários ocupam ${n * 50}px e sobram ${Math.round(spaceQueremainder)}px de tela ` +
      "abaixo do topo da lista — ela cabe inteira, e este caso não exercita rolagem " +
      "nenhuma. Sem mais slots no seed, o verde aqui não seria evidência.",
  ).toBeGreaterThan(spaceQueremainder);

  const measurement = await list.evaluate((el) => ({
    scroll: el.scrollHeight,
    cliente: el.clientHeight,
  }));
  expect(
    measurement.scroll,
    `a lista tem ${measurement.scroll}px de conteúdo em ${measurement.cliente}px de caixa iguais — ` +
      "ela não rola. O `overflow-y-auto` está lá e é inerte porque nenhum ancestral " +
      "define altura: o filho cresce e leva a caixa junto.",
  ).toBeGreaterThan(measurement.cliente);

  const last = horarios.last();
  await last.scrollIntoViewIfNeeded();
  await expect(
    last,
    "o último horário não entra na tela nem depois de rolar — é o que o dono viu",
  ).toBeInViewport();
  await last.click();
  await expect(
    page.getByTestId("confirmacao"),
    "cliquei no último horário e o painel não avançou",
  ).toBeVisible({ timeout: 15_000 });

  const positionOfSheet = await page
    .locator('[role="dialog"]')
    .first()
    .evaluate((el) => getComputedStyle(el).position);
  expect(
    positionOfSheet,
    "o Sheet deixou de ser `fixed` — a rolagem pode até parecer resolvida, mas o " +
      "painel virou conteúdo de página em vez de sobreposição",
  ).toBe("fixed");

  await page.screenshot({ path: "evidence/calendario/d4-lista-rola-1280x700.png", fullPage: false });
});

test("you can CLICK on a schedule — the final test is action, not measurement", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await abrirpanelwithdayChosen(page, credentialsLocal1.agenda!.tipo_nome);

  const schedule = page.locator('[data-testid^="horario-"]').first();
  await expect(schedule, "o dia foi escolhido e nenhum horário apareceu").toBeVisible({
    timeout: 15_000,
  });
  await schedule.click({ timeout: 10_000 });

  await expect(
    page.getByTestId("confirmacao"),
    "cliquei no horário e o painel não avançou para a confirmação",
  ).toBeVisible({ timeout: 15_000 });

  await page.screenshot({ path: "evidence/calendario/d1-painel-cabe-1280.png", fullPage: false });
});

for (const viewport of [
  { width: 1024, height: 560 },
  { width: 1280, height: 500 },
  { width: 390, height: 700 },
]) {
  test(`the form scrolls with the mouse until confirmed and saves — ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const credentialsLocal1 = readcredentials();
    await signIn(page, credentialsLocal1);
    await abrirpanelwithdayChosen(page, credentialsLocal1.agenda!.tipo_nome);
    await page.locator('[data-testid^="horario-"]').first().click({ timeout: 15_000 });

    const dialog = page.getByRole("dialog");
    const confirm = page.getByTestId("confirmar-marcacao");
    await expect(confirm).toBeVisible();

    await dialog.evaluate((el) => {
      el.scrollTop = 0;
    });
    const bounds = await dialog.boundingBox();
    if (!bounds) throw new Error("Formulário sem área na tela");
    await page.mouse.move(bounds.x + 8, bounds.y + Math.min(150, bounds.height / 2));
    for (let step = 0; step < 20; step += 1) {
      const button = await confirm.boundingBox();
      if (button && button.y >= 0 && button.y + button.height <= viewport.height) break;
      await page.mouse.wheel(0, 200);
      await page.waitForTimeout(100);
    }
    await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(confirm).toBeInViewport({ ratio: 1 });

    const geometria = await confirm.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const target = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { topo: r.top, base: r.bottom, janela: innerHeight, acerta: target !== null && el.contains(target) };
    });
    expect(geometria.topo).toBeGreaterThanOrEqual(0);
    expect(geometria.base).toBeLessThanOrEqual(geometria.janela);
    expect(geometria.acerta, "o botão está encoberto ou cortado por um ancestral").toBe(true);
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      "nasceu transbordo horizontal no Sheet",
    ).toBeLessThanOrEqual(1);

    fs.mkdirSync("evidence/calendario", { recursive: true });
    await page.screenshot({ path: `evidence/calendario/formulario-confirmar-${viewport.width}x${viewport.height}.png` });

    const recording = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/agenda/agendamentos",
    );
    await confirm.click();
    expect((await recording).ok(), "o compromisso precisa ser gravado pelo backend").toBe(true);
    await expect(page.getByText("Booked.", { exact: true })).toBeVisible();
  });
}
