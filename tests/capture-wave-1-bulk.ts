
import { chromium } from "@playwright/test";

import { cardLocator, gotoBoard, login, shotPage } from "./qa-helpers";

const LEAD_AGENT = "Rogério Paiva — avaliação inicial";
const ITEM_MENU = "Me";
const HUMAN = "E2E Manager";

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();

  const errors: string[] = [];
  const http400: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("/monitoring")) {
      http400.push(`${r.status()} ${r.url().slice(0, 90)}`);
    }
  });

  await login(page, "manager");
  await gotoBoard(page);

  const { card } = await cardLocator(page, LEAD_AGENT);
  const before = await card.textContent();
  console.info(`[antes] card: ${(before ?? "").replace(/\s+/g, " ").slice(0, 80)}`);


  await card.click();
  const bar = page.getByText(/\d+ selecionado/);
  await bar.waitFor({ state: "visible", timeout: 10_000 });
  console.info(`[selecao] ${await bar.textContent()}`);
  await shotPage(page, "wave-1-bulk-selecionado.png", false);

  await page.getByRole("button", { name: /Atribuir a/ }).click();
  const target = page.getByRole("menuitem", { name: ITEM_MENU, exact: true }).first();
  if ((await target.count()) === 0) {
    const items = await page.getByRole("menuitem").allTextContents();
    throw new Error(
      `[bulk] item "${ITEM_MENU}" não aparece no menu de atribuição em massa.\n` +
        `Itens presentes: ${items.map((t) => `"${t}"`).join(", ")}`,
    );
  }
  await target.click();
  await page.waitForTimeout(2500);

  const after = await cardLocator(page, LEAD_AGENT);
  const state = await after.card.evaluate((el: Element) => {
    const badge = el.querySelector("[aria-label^='Responsável:']");
    const avatar = badge?.querySelector("span[aria-hidden]");
    const cls = avatar?.className ?? "";
    return {
      aria: badge?.getAttribute("aria-label") ?? null,
      preenchido: /bg-accent-soft/.test(cls),
      vazadoComAnel: /border/.test(cls) && /ring/.test(cls),
    };
  });

  const ok =
    state.aria === `Responsável: ${HUMAN}` && state.preenchido && !state.vazadoComAnel;
  console.info(
    `${ok ? "PASS" : "FALHA"}  lote atribuiu humano sobre lead de dono AGENTE — aria="${state.aria}" preenchido=${state.preenchido} vazadoComAnel=${state.vazadoComAnel}`,
  );
  console.info(`  HTTP >=400 durante a operação: ${http400.length ? http400.join(" | ") : "nenhum"}`);
  console.info(`  erros de console: ${errors.length ? errors.slice(0, 2).join(" | ") : "nenhum"}`);
  await shotPage(page, "wave-1-bulk-apos-atribuir.png", false);

  await browser.close();
  if (!ok || http400.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Prova do lote falhou:", err);
  process.exit(1);
});
