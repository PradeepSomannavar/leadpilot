import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { escolherPrimeiroDiaCheio } from "./helpers/agenda-semana-integra";

const RAIZ = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 180_000 });

interface Creds {
  password: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: { tipo_nome: string };
}

function lerCreds(): Creds {
  const p = path.join(RAIZ, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  let c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit", cwd: RAIZ });
    c = JSON.parse(fs.readFileSync(p, "utf8")) as Creds;
  }
  return c;
}

async function entrar(page: Page, creds: Creds) {
  const usuario = creds.users.manager;
  if (!usuario) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(usuario.email);
  await page.getByLabel(/senha/i).fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

async function abrirPainelComDiaEscolhido(page: Page, nomeDoTipo: string): Promise<void> {
  await page.goto("/app/agenda");
  await page.getByRole("button", { name: /Novo agendamento/i }).click();
  const painel = page.getByTestId("painel-de-marcacao");
  await expect(painel).toBeVisible({ timeout: 20_000 });

  await expect(page.getByTestId("tipos-de-agendamento")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: new RegExp(`^${nomeDoTipo}`) }).click();

  await escolherPrimeiroDiaCheio(page);

  const coluna = page.getByTestId("coluna-de-horarios");
  await expect(coluna).toHaveAttribute("data-aberta", "true", { timeout: 15_000 });

  await expect(async () => {
    const a = (await coluna.boundingBox())?.width ?? 0;
    await page.waitForTimeout(120);
    const b = (await coluna.boundingBox())?.width ?? 0;
    expect(a, "a largura da coluna ainda está mudando").toBe(b);
    expect(b, "a coluna não chegou a abrir").toBeGreaterThan(0);
  }).toPass({ timeout: 10_000 });
}

for (const viewport of [
  // 900 é o EMPILHADO: abaixo de `lg` os horários viram seção sob o calendário.
  // Sem este caso, o conserto poderia quebrar as telas menores sem nada acusar.
  { name: "900×800 (empilhado)", width: 900, height: 800 },
  { name: "1024×800 (limiar das 3 colunas)", width: 1024, height: 800 },
  { name: "1280×800 (notebook comum)", width: 1280, height: 800 },
  { name: "1440×900", width: 1440, height: 900 },
  // 1920 está aqui para provar que o defeito NÃO some em tela grande — o Sheet
  // é fixo em 768px e ancorado à direita, então o transbordo é idêntico.
  { name: "1920×1080", width: 1920, height: 1080 },
]) {
  test(`a coluna de horários cabe DENTRO do painel — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const creds = lerCreds();
    await entrar(page, creds);
    await abrirPainelComDiaEscolhido(page, creds.agenda!.tipo_nome);

    const painel = page.getByTestId("painel-de-marcacao");
    const horarios = page.getByTestId("coluna-de-horarios");
    const sheet = page.locator('[role="dialog"]').first();

    const cxSheet = await sheet.boundingBox();
    const cxPainel = await painel.boundingBox();
    const cxHorarios = await horarios.boundingBox();
    expect(cxSheet, "o Sheet não tem caixa — o painel não está dentro de um diálogo").not.toBeNull();
    expect(cxPainel, "o painel não tem caixa — ele não renderizou").not.toBeNull();
    expect(cxHorarios, "a coluna de horários não tem caixa").not.toBeNull();
    const sh = cxSheet as { x: number; width: number };
    const p = cxPainel as { x: number; width: number };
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

    // ── RÉGUA 3: caber por não existir não é caber ───────────────────────────
    expect(
      h.width,
      `a coluna cabe mas ficou com ${Math.round(h.width)}px — espremida a ponto de não ` +
        "dar para ler nem clicar num horário",
    ).toBeGreaterThan(100);
  });
}

test("a lista de horários ROLA, e o último horário é alcançável — 1280×700", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const creds = lerCreds();
  await entrar(page, creds);
  await abrirPainelComDiaEscolhido(page, creds.agenda!.tipo_nome);

  const lista = page.getByTestId("lista-de-horarios");
  await expect(lista).toBeVisible({ timeout: 15_000 });
  const horarios = page.locator('[data-testid^="horario-"]');
  const n = await horarios.count();

  const topoDaLista = (await lista.boundingBox())?.y ?? 0;
  const alturaDaJanela = page.viewportSize()?.height ?? 0;
  const espacoQueSobra = alturaDaJanela - topoDaLista;
  expect(
    n * 50,
    `${n} horários ocupam ${n * 50}px e sobram ${Math.round(espacoQueSobra)}px de tela ` +
      "abaixo do topo da lista — ela cabe inteira, e este caso não exercita rolagem " +
      "nenhuma. Sem mais slots no seed, o verde aqui não seria evidência.",
  ).toBeGreaterThan(espacoQueSobra);

  // ── RÉGUA 4: o mecanismo ─────────────────────────────────────────────────
  const medida = await lista.evaluate((el) => ({
    scroll: el.scrollHeight,
    cliente: el.clientHeight,
  }));
  expect(
    medida.scroll,
    `a lista tem ${medida.scroll}px de conteúdo em ${medida.cliente}px de caixa iguais — ` +
      "ela não rola. O `overflow-y-auto` está lá e é inerte porque nenhum ancestral " +
      "define altura: o filho cresce e leva a caixa junto.",
  ).toBeGreaterThan(medida.cliente);

  // ── RÉGUA 5: o desfecho, na língua de quem usa ───────────────────────────
  const ultimo = horarios.last();
  await ultimo.scrollIntoViewIfNeeded();
  await expect(
    ultimo,
    "o último horário não entra na tela nem depois de rolar — é o que o dono viu",
  ).toBeInViewport();
  await ultimo.click();
  await expect(
    page.getByTestId("confirmacao"),
    "cliquei no último horário e o painel não avançou",
  ).toBeVisible({ timeout: 15_000 });

  const posicaoDoSheet = await page
    .locator('[role="dialog"]')
    .first()
    .evaluate((el) => getComputedStyle(el).position);
  expect(
    posicaoDoSheet,
    "o Sheet deixou de ser `fixed` — a rolagem pode até parecer resolvida, mas o " +
      "painel virou conteúdo de página em vez de sobreposição",
  ).toBe("fixed");

  await page.screenshot({ path: "evidence/calendario/d4-lista-rola-1280x700.png", fullPage: false });
});

test("dá para CLICAR num horário — o teste final é a ação, não a medida", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const creds = lerCreds();
  await entrar(page, creds);
  await abrirPainelComDiaEscolhido(page, creds.agenda!.tipo_nome);

  const horario = page.locator('[data-testid^="horario-"]').first();
  await expect(horario, "o dia foi escolhido e nenhum horário apareceu").toBeVisible({
    timeout: 15_000,
  });
  // `timeout` curto de propósito: se o botão estiver fora do alcance, quero a
  // falha rápida e com a mensagem certa, não 150s de espera.
  await horario.click({ timeout: 10_000 });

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
  test(`o formulário rola com o mouse até confirmar e grava — ${viewport.width}×${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const creds = lerCreds();
    await entrar(page, creds);
    await abrirPainelComDiaEscolhido(page, creds.agenda!.tipo_nome);
    await page.locator('[data-testid^="horario-"]').first().click({ timeout: 15_000 });

    const dialog = page.getByRole("dialog");
    const confirmar = page.getByTestId("confirmar-marcacao");
    await expect(confirmar).toBeVisible();

    // Volta ao topo e rola com a roda, em passos: um salto único passa do botão
    // no celular, onde o formulário é curto.
    await dialog.evaluate((el) => {
      el.scrollTop = 0;
    });
    const bounds = await dialog.boundingBox();
    if (!bounds) throw new Error("Formulário sem área na tela");
    await page.mouse.move(bounds.x + 8, bounds.y + Math.min(150, bounds.height / 2));
    for (let passo = 0; passo < 20; passo += 1) {
      const botao = await confirmar.boundingBox();
      if (botao && botao.y >= 0 && botao.y + botao.height <= viewport.height) break;
      await page.mouse.wheel(0, 200);
      await page.waitForTimeout(100);
    }
    await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(confirmar).toBeInViewport({ ratio: 1 });

    const geometria = await confirmar.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const alvo = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { topo: r.top, base: r.bottom, janela: innerHeight, acerta: alvo !== null && el.contains(alvo) };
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

    const gravacao = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/agenda/agendamentos",
    );
    await confirmar.click();
    expect((await gravacao).ok(), "o compromisso precisa ser gravado pelo backend").toBe(true);
    await expect(page.getByText("Booked.", { exact: true })).toBeVisible();
  });
}
