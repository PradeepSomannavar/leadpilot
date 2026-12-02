
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import * as fs from "node:fs";

import { BASE, CARD_ATTR, CREDS, EVIDENCE, gotoBoard, login, loginAs, shotPage } from "./qa-helpers";

const TARGET = "Marina Costa — clareamento";
const WAIT_REALTIME_MS = 15_000;

const results: { nome: string; ok: boolean; detalhe: string }[] = [];
function record(name: string, ok: boolean, detail: string): void {
  results.push({ nome: name, ok, detalhe: detail });
  console.info(`${ok ? "PASS" : "FALHA"}  ${name} — ${detail}`);
}


async function columnCard(page: Page, titulo: string): Promise<string | null> {
  return page.evaluate(
    ({ attr, alvo: target }: { attr: string; alvo: string }) => {
      for (const card of Array.from(document.querySelectorAll(`[${attr}]`))) {
        if (!(card.textContent ?? "").includes(target)) continue;
        const column = card.closest("[data-rfd-droppable-id]");
        const titulo = column?.parentElement?.querySelector("h2, h3, header")?.textContent;
        return (titulo ?? column?.getAttribute("data-rfd-droppable-id") ?? "?").trim();
      }
      return null;
    },
    { attr: CARD_ATTR, alvo: titulo },
  );
}


async function moveByKeyboard(page: Page, titulo: string): Promise<void> {
  const card = page.locator(`[${CARD_ATTR}]`).filter({ hasText: titulo }).first();
  await card.focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  await page.waitForTimeout(1200);
}

async function waitWithoutReload(
  page: Page,
  titulo: string,
  columnOld: string,
): Promise<{ chegou: boolean; apenasAposReload: boolean; colunaFinal: string | null }> {
  const limit = Date.now() + WAIT_REALTIME_MS;
  while (Date.now() < limit) {
    const current = await columnCard(page, titulo);
    if (current && current !== columnOld) {
      return { chegou: true, apenasAposReload: false, colunaFinal: current };
    }
    await page.waitForTimeout(500);
  }
  await page.reload();
  await page
    .locator(`[${CARD_ATTR}]`)
    .first()
    .waitFor({ state: "visible", timeout: 20_000 })
    .catch(() => null);
  const after = await columnCard(page, titulo);
  return {
    chegou: false,
    apenasAposReload: !!after && after !== columnOld,
    colunaFinal: after,
  };
}

async function openTenantB(ctx: BrowserContext): Promise<Page> {
  const page = await ctx.newPage();
  const b = CREDS.tenant_b;
  await loginAs(page, {
    email: b.email,
    password: b.password,
    totpSecret: b.totp?.secret,
    rotulo: "tenant B",
  });
  await page.goto(`${BASE}/app/pipelines/${b.pipeline_id}`);
  await page.waitForLoadState("networkidle").catch(() => null);
  console.info(`[aba C] tenant B logado (${b.email}) → ${page.url()}`);
  return page;
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  if (!CREDS.tenant_b) {
    throw new Error("falta o bloco tenant_b — rode: npx tsx scripts/seed-e2e-tenant-b.ts");
  }
  const browser = await chromium.launch();



  const ctxLocal = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const ctxC = await browser.newContext({ viewport: { width: 1440, height: 900 } });

  const tab = await ctxLocal.newPage();
  const tabB = await ctxB.newPage();
  await login(tab, "manager");
  await gotoBoard(tab);
  await login(tabB, "manager");
  await gotoBoard(tabB);
  const tabC = await openTenantB(ctxC);

  const columnBefore = await columnCard(tab, TARGET);
  const columnBeforeB = await columnCard(tabB, TARGET);
  const cardsOfC = await tabC.locator(`[${CARD_ATTR}]`).allTextContents();
  const leakedBefore = cardsOfC.some((t) => t.includes(TARGET));
  console.info(`[estado] A="${columnBefore}"  B="${columnBeforeB}"  C vê o lead da org A? ${leakedBefore}`);
  record(
    "aba C renderizou o board DELA — pré-condição do isolamento",
    cardsOfC.length > 0,
    cardsOfC.length > 0
      ? `${cardsOfC.length} card(s) do tenant B na tela`
      : "board do tenant B VAZIO — qualquer afirmação de isolamento aqui passa por ausência, não por acerto",
  );
  record(
    "isolamento inicial: aba C não enxerga lead de outra org",
    cardsOfC.length > 0 && !leakedBefore,
    cardsOfC.length === 0
      ? "inconclusivo: board do tenant B vazio"
      : leakedBefore
        ? "VAZOU — o board do tenant B mostra lead da org A"
        : "board do tenant B só com dados dele",
  );

  await shotPage(tabB, "wave-3-aba-b-antes.png", false);

  console.info(`[ação] aba A move "${TARGET}" pelo teclado…`);
  await moveByKeyboard(tab, TARGET);
  const columnAfter = await columnCard(tab, TARGET);
  record(
    "aba A: card mudou de coluna",
    !!columnAfter && columnAfter !== columnBefore,
    `"${columnBefore}" → "${columnAfter}"`,
  );

  const r = await waitWithoutReload(tabB, TARGET, columnBeforeB ?? "");
  record(
    "aba B: mudança aparece SEM reload",
    r.chegou,
    r.chegou
      ? `chegou em "${r.colunaFinal}" sem F5`
      : r.apenasAposReload
        ? `SÓ APARECEU APÓS RELOAD — o evento saiu, o cliente não escutou. Investigar o hook e o filtro do canal (não a publicação).`
        : `NÃO APARECEU nem após reload (coluna final "${r.colunaFinal}") — o evento nunca saiu. Investigar publicação e trigger.`,
  );
  await shotPage(tabB, "wave-3-aba-b-depois.png", false);

  const leakedAfter = (await tabC.locator(`[${CARD_ATTR}]`).allTextContents()).some((t) =>
    t.includes(TARGET),
  );
  record(
    "isolamento: aba C NÃO recebeu o evento da org A",
    r.chegou && !leakedAfter,
    !r.chegou
      ? "inconclusivo: a aba B também não recebeu — com a entrega morta, o silêncio do tenant B não prova isolamento"
      : leakedAfter
        ? "VAZOU entre tenants"
        : "a entrega funcionou para o tenant A e nada chegou no tenant B",
  );
  await shotPage(tabC, "wave-3-aba-c-outro-tenant.png", false);

  await browser.close();

  const failures = results.filter((x) => !x.ok);
  console.info(`\n=== WAVE 3 / cenário 9: ${results.length - failures.length}/${results.length} PASS ===`);
  for (const f of failures) console.info(`  FALHA ${f.nome}: ${f.detalhe}`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Realtime (cenário 9) falhou:", err);
  process.exit(1);
});
