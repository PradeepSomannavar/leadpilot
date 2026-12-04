import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const root = path.resolve(__dirname, "../..");

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string; fuso?: string };
}

function labelNotimezone(instante: Date, timezone: string): string {
  const fmt = new Intl.DateTimeFormat("pt-BR", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return fmt.format(instante);
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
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
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
}

async function chooseOtypeOfSeed(page: Page, name: string) {
  const selector = page.getByTestId("tipo-da-grade");
  if ((await selector.count()) === 0) return;
  await selector.getByRole("button", { name: new RegExp(`^${name}$`) }).click();
}

function blockFree(page: Page) {
  return page.locator('[data-testid^="bloco-"][data-livre="true"]').first();
}

function blockBlocked(page: Page) {
  return page
    .locator('[data-testid^="bloco-"][data-livre="false"]:not([aria-label*="já passou"])')
    .first();
}

async function irToAweekIntegrates(page: Page) {
  await irParaASemanaSeguinte(page);
  await expect(
    blockFree(page),
    "nenhum bloco livre na semana desenhada — a rota de horários respondeu vazio, " +
      "ou a grade não está consultando a disponibilidade",
  ).toBeAttached({ timeout: 25_000 });
}

function scheduleDoblock(testid: string): { dia: string; hora: string } {
  const m = /^bloco-(\d{4}-\d{2}-\d{2})-(\d{2}:\d{2})$/.exec(testid);
  if (!m) throw new Error(`testid de bloco fora do formato esperado: ${testid}`);
  return { dia: m[1]!, hora: m[2]! };
}

async function distanciaVertical(page: Page, of: string, until: string): Promise<number> {
  return page.evaluate(
    ([a, b]) => {
      const y = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) throw new Error(`elemento ausente na medição: ${selector}`);
        return el.getBoundingClientRect().y;
      };
      return y(a) - y(b);
    },
    [of, until] as const,
  );
}

test.describe.configure({ timeout: 150_000 });

test("clicking on a free block opens the appointment at THAT time", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await chooseOtypeOfSeed(page, credentialsLocal1.agenda!.tipo_nome);
  await irToAweekIntegrates(page);

  const block = blockFree(page);
  const label = (await block.getAttribute("aria-label"))!;
  const offered = /Marcar às (\d{2}:\d{2})/.exec(label)?.[1];
  expect(offered, `o bloco livre não anuncia o horário que vai marcar: "${label}"`).toBeTruthy();

  await block.click();

  const panel = page.getByTestId("painel-de-marcacao");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(
    panel,
    "o painel abriu, mas não no tempo de confirmar — quem clicou num bloco já escolheu o horário",
  ).toHaveAttribute("data-tempo", "confirmando", { timeout: 10_000 });
  await expect(page.getByTestId("confirmacao")).toContainText(offered!);
  await page.screenshot({ path: "evidence/calendario/grade-clique-abre-no-horario.png" });
});

test("block out of availability does not mark — and says why", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await chooseOtypeOfSeed(page, credentialsLocal1.agenda!.tipo_nome);
  await irToAweekIntegrates(page);

  const blocked = blockBlocked(page);
  await expect(blocked).toBeAttached({ timeout: 15_000 });

  await expect(blocked).toBeDisabled();

  const reason = (await blocked.getAttribute("aria-label"))!;
  expect(
    reason,
    `o bloco bloqueado não explica nada: "${reason}"`,
  ).toMatch(/fora dos horários|não publicou|já há um compromisso|não consegui carregar/);
  await expect(blocked).toHaveAttribute("title", /.+/);

  await blocked.click({ force: true });
  await expect(page.getByTestId("painel-de-marcacao")).toHaveCount(0);
  await page.screenshot({ path: "evidence/calendario/grade-bloco-recusado-diz-por-que.png" });
});

test("dragging a card reschedules — and the new time survives the reload", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await chooseOtypeOfSeed(page, credentialsLocal1.agenda!.tipo_nome);
  await irToAweekIntegrates(page);

  const responses: string[] = [];
  page.on("response", (r) => {
    if (!r.url().includes("/api/v1/agenda/agendamentos")) return;
    void r
      .text()
      .then((t) => responses.push(`${r.status()} ${r.request().method()} ${t.slice(0, 300)}`))
      .catch(() => undefined);
  });

  const origem = blockFree(page);
  const testidOrigem = (await origem.getAttribute("data-testid"))!;
  await origem.click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  const created = responses.find((r) => r.startsWith("201 POST"));
  const id = created?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(id, `o POST não devolveu id. Respostas:\n${responses.join("\n")}`).toBeTruthy();

  const card = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(card).toBeVisible({ timeout: 20_000 });

  await expect(
    page.locator(`[data-testid="${testidOrigem}"]`),
    "o horário recém-marcado continua sendo oferecido — a grade não reconsultou a disponibilidade",
  ).toHaveAttribute("data-livre", "false", { timeout: 20_000 });

  const { dia: day } = scheduleDoblock(testidOrigem);
  const target = page.locator(`[data-testid^="bloco-${day}-"][data-livre="true"]`).first();
  await expect(target).toBeAttached({ timeout: 15_000 });
  const testidtarget = (await target.getAttribute("data-testid"))!;
  const scheduleOffered = /Marcar às (\d{2}:\d{2})/.exec((await target.getAttribute("aria-label"))!)![1]!;
  expect(
    testidtarget,
    "o alvo do arraste é o mesmo bloco de origem — a semana só tem uma vaga e o caso não prova nada",
  ).not.toBe(testidOrigem);

  await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const boxCard = (await card.boundingBox())!;
  const boxtarget = (await target.boundingBox())!;
  expect(
    boxCard.y > 0 && boxtarget.y > 0,
    `card (y=${Math.round(boxCard.y)}) e alvo (y=${Math.round(boxtarget.y)}) não estão ` +
      "visíveis ao mesmo tempo — o arraste não teria como acontecer nem com o produto certo",
  ).toBe(true);

  await page.mouse.move(boxCard.x + boxCard.width / 2, boxCard.y + 4);
  await page.mouse.down();
  await page.mouse.move(boxtarget.x + boxtarget.width / 2, boxtarget.y + 4, { steps: 12 });
  await expect(
    page.getByTestId("fantasma-do-arraste"),
    "arrastar não desenhou onde o card cairia — o gesto não está sendo capturado",
  ).toBeVisible();
  await page.screenshot({ path: "evidence/calendario/grade-arraste-fantasma.png" });
  await page.mouse.up();

  const confirmation = page.getByTestId("confirmar-remarcacao");
  await expect(
    confirmation,
    "soltar remarcou sem perguntar — o cliente do outro lado recebe aviso de remarcação",
  ).toBeVisible({ timeout: 10_000 });
  await expect(confirmation).toContainText(scheduleOffered);
  await page.screenshot({ path: "evidence/calendario/grade-confirma-antes-de-remarcar.png" });
  await page.getByTestId("confirmar-remarcacao-botao").click();

  await expect
    .poll(
      async () => {
        const r = await page.request.get(
          `/api/v1/agenda/agendamentos?de=${encodeURIComponent(new Date(Date.now() - 86_400_000).toISOString())}` +
            `&ate=${encodeURIComponent(new Date(Date.now() + 30 * 86_400_000).toISOString())}`,
        );
        const body = (await r.json()) as { data?: Array<{ id: string; iniciaEm: string }> };
        const targetInApi = (body.data ?? []).find((a) => a.id === id);
        return targetInApi
          ? labelNotimezone(new Date(targetInApi.iniciaEm), credentialsLocal1.agenda!.fuso ?? "UTC")
          : "ausente";
      },
      { timeout: 20_000, message: "o servidor não registrou o horário novo" },
    )
    .toBe(scheduleOffered);

  await page.reload();
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
  await irParaASemanaSeguinte(page);
  const cardafter = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(cardafter).toHaveAttribute("aria-label", new RegExp(`${scheduleOffered} às`), {
    timeout: 20_000,
  });

  const selectorDonewSchedule = `[data-testid="bloco-${day}-${scheduleOffered}"]`;
  await page.locator(selectorDonewSchedule).scrollIntoViewIfNeeded();
  const outOfRange = await distanciaVertical(
    page,
    `button:has([data-testid="faixa-${id}"])`,
    selectorDonewSchedule,
  );
  expect(
    Math.abs(outOfRange),
    `o card foi remarcado para ${scheduleOffered} e está desenhado ${Math.round(
      outOfRange,
    )}px fora da faixa daquela hora`,
  ).toBeLessThanOrEqual(2);

  const erased = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id, reason: "limpeza da spec da grade interativa" },
  });
  expect(erased.ok(), `a spec não conseguiu cancelar o que criou (${erased.status()})`).toBe(true);
});

test("dragging out of availability is REFUSED and the card returns", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await chooseOtypeOfSeed(page, credentialsLocal1.agenda!.tipo_nome);
  await irToAweekIntegrates(page);

  const responses: string[] = [];
  page.on("response", (r) => {
    if (!r.url().includes("/api/v1/agenda/agendamentos")) return;
    void r
      .text()
      .then((t) => responses.push(`${r.status()} ${r.request().method()} ${t.slice(0, 200)}`))
      .catch(() => undefined);
  });

  const origem = blockFree(page);
  const testidOrigem = (await origem.getAttribute("data-testid"))!;
  await origem.click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  const id = responses.find((r) => r.startsWith("201 POST"))?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(id, `o POST não devolveu id. Respostas:\n${responses.join("\n")}`).toBeTruthy();

  const card = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(card).toBeVisible({ timeout: 20_000 });
  const labelbefore = (await card.getAttribute("aria-label"))!;

  const distanciaAoblock = () =>
    distanciaVertical(page, `button:has([data-testid="faixa-${id}"])`, `[data-testid="${testidOrigem}"]`);
  const distanciabefore = await distanciaAoblock();

  const blocked = blockBlocked(page);
  await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const boxCard = (await card.boundingBox())!;
  const boxBlocked = (await blocked.boundingBox())!;

  await page.mouse.move(boxCard.x + boxCard.width / 2, boxCard.y + 4);
  await page.mouse.down();
  await page.mouse.move(boxBlocked.x + boxBlocked.width / 2, boxBlocked.y + 4, {
    steps: 12,
  });
  await expect(page.getByTestId("fantasma-do-arraste")).toHaveAttribute("data-valido", "false");
  await page.mouse.up();

  await expect(page.getByTestId("remarcacao-recusada")).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: "evidence/calendario/grade-arraste-recusado.png" });
  await expect(page.getByTestId("confirmar-remarcacao")).toHaveCount(0);

  await expect(card).toHaveAttribute("aria-label", labelbefore);
  expect(
    Math.abs((await distanciaAoblock()) - distanciabefore),
    "o arraste foi recusado e o card ficou no lugar novo — a tela está mentindo sobre o horário",
  ).toBeLessThanOrEqual(1);

  expect(
    responses.filter((r) => r.includes(" PATCH ")),
    `um destino inválido virou PATCH: ${responses.join(" | ")}`,
  ).toHaveLength(0);

  const erased = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id, reason: "limpeza da spec da grade interativa" },
  });
  expect(erased.ok(), `a spec não conseguiu cancelar o que criou (${erased.status()})`).toBe(true);
});
