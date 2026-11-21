import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { irParaASemanaSeguinte } from "./helpers/agenda-semana-integra";

const RAIZ = path.resolve(__dirname, "../..");

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string; tipo_slug: string; fuso?: string };
}

function rotuloNoFuso(instante: Date, fuso: string): string {
  const fmt = new Intl.DateTimeFormat("pt-BR", {
    timeZone: fuso,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return fmt.format(instante);
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  if (!c.agenda) throw new Error("seed-e2e-agenda não gravou o bloco `agenda`");
  return c;
}

async function entrar(page: Page, creds: Creds) {
  // `manager` e não `admin`: o admin do seed tem MFA com challenge, e esta spec
  // não é sobre login. Mesmo molde das irmãs.
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
}

async function escolherOTipoDoSeed(page: Page, nome: string) {
  const seletor = page.getByTestId("tipo-da-grade");
  // Organização com um tipo só não precisa de seletor, e ele não é renderizado.
  if ((await seletor.count()) === 0) return;
  await seletor.getByRole("button", { name: new RegExp(`^${nome}$`) }).click();
}

function blocoLivre(page: Page) {
  return page.locator('[data-testid^="bloco-"][data-livre="true"]').first();
}

/** Um bloco recusado que NÃO é do passado — o que tem de explicar a regra. */
function blocoBloqueado(page: Page) {
  return page
    .locator('[data-testid^="bloco-"][data-livre="false"]:not([aria-label*="já passou"])')
    .first();
}

async function irParaASemanaIntegra(page: Page) {
  await irParaASemanaSeguinte(page);
  await expect(
    blocoLivre(page),
    "nenhum bloco livre na semana desenhada — a rota de horários respondeu vazio, " +
      "ou a grade não está consultando a disponibilidade",
  ).toBeAttached({ timeout: 25_000 });
}

/** O `data-testid` diz o dia e a hora do bloco: `bloco-2026-08-28-09:30`. */
function horarioDoBloco(testid: string): { dia: string; hora: string } {
  const m = /^bloco-(\d{4}-\d{2}-\d{2})-(\d{2}:\d{2})$/.exec(testid);
  if (!m) throw new Error(`testid de bloco fora do formato esperado: ${testid}`);
  return { dia: m[1]!, hora: m[2]! };
}

async function distanciaVertical(page: Page, de: string, ate: string): Promise<number> {
  return page.evaluate(
    ([a, b]) => {
      const y = (seletor: string) => {
        const el = document.querySelector(seletor);
        if (!el) throw new Error(`elemento ausente na medição: ${seletor}`);
        return el.getBoundingClientRect().y;
      };
      return y(a) - y(b);
    },
    [de, ate] as const,
  );
}

test.describe.configure({ timeout: 150_000 });

test("clicar num bloco livre abre a marcação NAQUELE horário", async ({ page }) => {
  const creds = lerCreds();
  await entrar(page, creds);
  await escolherOTipoDoSeed(page, creds.agenda!.tipo_nome);
  await irParaASemanaIntegra(page);

  const bloco = blocoLivre(page);
  const rotulo = (await bloco.getAttribute("aria-label"))!;
  const oferecido = /Marcar às (\d{2}:\d{2})/.exec(rotulo)?.[1];
  expect(oferecido, `o bloco livre não anuncia o horário que vai marcar: "${rotulo}"`).toBeTruthy();

  await bloco.click();

  const painel = page.getByTestId("painel-de-marcacao");
  await expect(painel).toBeVisible({ timeout: 15_000 });
  await expect(
    painel,
    "o painel abriu, mas não no tempo de confirmar — quem clicou num bloco já escolheu o horário",
  ).toHaveAttribute("data-tempo", "confirmando", { timeout: 10_000 });
  await expect(page.getByTestId("confirmacao")).toContainText(oferecido!);
  // A evidência é gravada DEPOIS da asserção, e não no lugar dela: imagem prova
  // o que a régua já mediu, e serve para o humano que vai revisar sem rodar.
  await page.screenshot({ path: "evidence/calendario/grade-clique-abre-no-horario.png" });
});

test("bloco fora da disponibilidade não marca — e diz por quê", async ({ page }) => {
  const creds = lerCreds();
  await entrar(page, creds);
  await escolherOTipoDoSeed(page, creds.agenda!.tipo_nome);
  await irParaASemanaIntegra(page);

  const bloqueado = blocoBloqueado(page);
  await expect(bloqueado).toBeAttached({ timeout: 15_000 });

  await expect(bloqueado).toBeDisabled();

  // E DIZ POR QUÊ. A frase sai da mesma conta que apaga o bloco; sem ela o
  // usuário vê uma área morta e conclui que o produto quebrou.
  const razao = (await bloqueado.getAttribute("aria-label"))!;
  expect(
    razao,
    `o bloco bloqueado não explica nada: "${razao}"`,
  ).toMatch(/fora dos horários|não publicou|já há um compromisso|não consegui carregar/);
  await expect(bloqueado).toHaveAttribute("title", /.+/);

  // Clicar não abre marcação nenhuma.
  await bloqueado.click({ force: true });
  await expect(page.getByTestId("painel-de-marcacao")).toHaveCount(0);
  await page.screenshot({ path: "evidence/calendario/grade-bloco-recusado-diz-por-que.png" });
});

test("arrastar um card remarca — e o horário novo sobrevive ao reload", async ({ page }) => {
  const creds = lerCreds();
  await entrar(page, creds);
  await escolherOTipoDoSeed(page, creds.agenda!.tipo_nome);
  await irParaASemanaIntegra(page);

  // ── o compromisso de trabalho, criado pelo caminho novo ────────────────
  const respostas: string[] = [];
  page.on("response", (r) => {
    if (!r.url().includes("/api/v1/agenda/agendamentos")) return;
    void r
      .text()
      .then((t) => respostas.push(`${r.status()} ${r.request().method()} ${t.slice(0, 300)}`))
      .catch(() => undefined);
  });

  const origem = blocoLivre(page);
  const testidOrigem = (await origem.getAttribute("data-testid"))!;
  await origem.click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  const criado = respostas.find((r) => r.startsWith("201 POST"));
  const id = criado?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(id, `o POST não devolveu id. Respostas:\n${respostas.join("\n")}`).toBeTruthy();

  const card = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(card).toBeVisible({ timeout: 20_000 });

  await expect(
    page.locator(`[data-testid="${testidOrigem}"]`),
    "o horário recém-marcado continua sendo oferecido — a grade não reconsultou a disponibilidade",
  ).toHaveAttribute("data-livre", "false", { timeout: 20_000 });

  // ── o alvo: outro bloco livre, no mesmo dia ────────────────────────────
  const { dia } = horarioDoBloco(testidOrigem);
  const alvo = page.locator(`[data-testid^="bloco-${dia}-"][data-livre="true"]`).first();
  await expect(alvo).toBeAttached({ timeout: 15_000 });
  const testidAlvo = (await alvo.getAttribute("data-testid"))!;
  const horarioOferecido = /Marcar às (\d{2}:\d{2})/.exec((await alvo.getAttribute("aria-label"))!)![1]!;
  expect(
    testidAlvo,
    "o alvo do arraste é o mesmo bloco de origem — a semana só tem uma vaga e o caso não prova nada",
  ).not.toBe(testidOrigem);

  await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const caixaCard = (await card.boundingBox())!;
  const caixaAlvo = (await alvo.boundingBox())!;
  // Sem os dois na tela ao mesmo tempo não há gesto de ponteiro possível — e a
  // falha diria "o arraste não funciona", que é a acusação errada.
  expect(
    caixaCard.y > 0 && caixaAlvo.y > 0,
    `card (y=${Math.round(caixaCard.y)}) e alvo (y=${Math.round(caixaAlvo.y)}) não estão ` +
      "visíveis ao mesmo tempo — o arraste não teria como acontecer nem com o produto certo",
  ).toBe(true);

  // ── o arraste, com o ponteiro de verdade ───────────────────────────────
  await page.mouse.move(caixaCard.x + caixaCard.width / 2, caixaCard.y + 4);
  await page.mouse.down();
  // Passos, e não um salto: o limiar de 4px só entra em arraste depois de um
  // `pointermove` de verdade, e um salto único não desenha o fantasma.
  await page.mouse.move(caixaAlvo.x + caixaAlvo.width / 2, caixaAlvo.y + 4, { steps: 12 });
  await expect(
    page.getByTestId("fantasma-do-arraste"),
    "arrastar não desenhou onde o card cairia — o gesto não está sendo capturado",
  ).toBeVisible();
  await page.screenshot({ path: "evidence/calendario/grade-arraste-fantasma.png" });
  await page.mouse.up();

  // ── confirmação ANTES de consumar: remarcar avisa quem está do outro lado ──
  const confirmacao = page.getByTestId("confirmar-remarcacao");
  await expect(
    confirmacao,
    "soltar remarcou sem perguntar — o cliente do outro lado recebe aviso de remarcação",
  ).toBeVisible({ timeout: 10_000 });
  await expect(confirmacao).toContainText(horarioOferecido);
  await page.screenshot({ path: "evidence/calendario/grade-confirma-antes-de-remarcar.png" });
  await page.getByTestId("confirmar-remarcacao-botao").click();

  await expect
    .poll(
      async () => {
        const r = await page.request.get(
          `/api/v1/agenda/agendamentos?de=${encodeURIComponent(new Date(Date.now() - 86_400_000).toISOString())}` +
            `&ate=${encodeURIComponent(new Date(Date.now() + 30 * 86_400_000).toISOString())}`,
        );
        const corpo = (await r.json()) as { data?: Array<{ id: string; iniciaEm: string }> };
        const alvoNaApi = (corpo.data ?? []).find((a) => a.id === id);
        return alvoNaApi
          ? rotuloNoFuso(new Date(alvoNaApi.iniciaEm), creds.agenda!.fuso ?? "UTC")
          : "ausente";
      },
      { timeout: 20_000, message: "o servidor não registrou o horário novo" },
    )
    .toBe(horarioOferecido);

  await page.reload();
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: 20_000 });
  await irParaASemanaSeguinte(page);
  const cardDepois = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(cardDepois).toHaveAttribute("aria-label", new RegExp(`${horarioOferecido} às`), {
    timeout: 20_000,
  });

  const seletorDoNovoHorario = `[data-testid="bloco-${dia}-${horarioOferecido}"]`;
  await page.locator(seletorDoNovoHorario).scrollIntoViewIfNeeded();
  const foraDaFaixa = await distanciaVertical(
    page,
    `button:has([data-testid="faixa-${id}"])`,
    seletorDoNovoHorario,
  );
  expect(
    Math.abs(foraDaFaixa),
    `o card foi remarcado para ${horarioOferecido} e está desenhado ${Math.round(
      foraDaFaixa,
    )}px fora da faixa daquela hora`,
  ).toBeLessThanOrEqual(2);

  // LIMPEZA, como as irmãs: sem isto cada corrida consome uma vaga da agenda.
  const apagou = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id, reason: "limpeza da spec da grade interativa" },
  });
  expect(apagou.ok(), `a spec não conseguiu cancelar o que criou (${apagou.status()})`).toBe(true);
});

test("arrastar para fora da disponibilidade é RECUSADO e o card volta", async ({ page }) => {
  const creds = lerCreds();
  await entrar(page, creds);
  await escolherOTipoDoSeed(page, creds.agenda!.tipo_nome);
  await irParaASemanaIntegra(page);

  const respostas: string[] = [];
  page.on("response", (r) => {
    if (!r.url().includes("/api/v1/agenda/agendamentos")) return;
    void r
      .text()
      .then((t) => respostas.push(`${r.status()} ${r.request().method()} ${t.slice(0, 200)}`))
      .catch(() => undefined);
  });

  const origem = blocoLivre(page);
  const testidOrigem = (await origem.getAttribute("data-testid"))!;
  await origem.click();
  await expect(page.getByTestId("painel-de-marcacao")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("confirmar-marcacao").click();
  await expect(page.getByTestId("ver-na-agenda")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");

  const id = respostas.find((r) => r.startsWith("201 POST"))?.match(/"id":"([0-9a-f-]{36})"/)?.[1];
  expect(id, `o POST não devolveu id. Respostas:\n${respostas.join("\n")}`).toBeTruthy();

  const card = page.locator(`button:has([data-testid="faixa-${id}"])`);
  await expect(card).toBeVisible({ timeout: 20_000 });
  const rotuloAntes = (await card.getAttribute("aria-label"))!;

  const distanciaAoBloco = () =>
    distanciaVertical(page, `button:has([data-testid="faixa-${id}"])`, `[data-testid="${testidOrigem}"]`);
  const distanciaAntes = await distanciaAoBloco();

  const bloqueado = blocoBloqueado(page);
  await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const caixaCard = (await card.boundingBox())!;
  const caixaBloqueada = (await bloqueado.boundingBox())!;

  await page.mouse.move(caixaCard.x + caixaCard.width / 2, caixaCard.y + 4);
  await page.mouse.down();
  await page.mouse.move(caixaBloqueada.x + caixaBloqueada.width / 2, caixaBloqueada.y + 4, {
    steps: 12,
  });
  // O fantasma existe e está marcado como INVÁLIDO — o gesto continua legível,
  // e a recusa é vista antes de soltar em vez de o card voltar sem explicação.
  await expect(page.getByTestId("fantasma-do-arraste")).toHaveAttribute("data-valido", "false");
  await page.mouse.up();

  // Recusa explícita, com o motivo. E NENHUMA confirmação: remarcar para um
  // horário fora da disponibilidade publicada não é uma pergunta a fazer.
  await expect(page.getByTestId("remarcacao-recusada")).toBeVisible({ timeout: 10_000 });
  await page.screenshot({ path: "evidence/calendario/grade-arraste-recusado.png" });
  await expect(page.getByTestId("confirmar-remarcacao")).toHaveCount(0);

  // O CARD VOLTOU. Não basta não ter remarcado: o card tem de estar onde
  // estava, senão a tela mente sobre o estado real.
  await expect(card).toHaveAttribute("aria-label", rotuloAntes);
  expect(
    Math.abs((await distanciaAoBloco()) - distanciaAntes),
    "o arraste foi recusado e o card ficou no lugar novo — a tela está mentindo sobre o horário",
  ).toBeLessThanOrEqual(1);

  // E o servidor não foi tocado: nenhum PATCH saiu.
  expect(
    respostas.filter((r) => r.includes(" PATCH ")),
    `um destino inválido virou PATCH: ${respostas.join(" | ")}`,
  ).toHaveLength(0);

  const apagou = await page.request.delete("/api/v1/agenda/agendamentos", {
    data: { id, reason: "limpeza da spec da grade interativa" },
  });
  expect(apagou.ok(), `a spec não conseguiu cancelar o que criou (${apagou.status()})`).toBe(true);
});
