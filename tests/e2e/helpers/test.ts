import { test as base, type Page } from "@playwright/test";

import {
  EMPTY_ERROR_EVIDENCE,
  wrapNavigation,
  REVEALED_NAVIGATION_METHODS,
  unrevealedBoxMessage,
  type ServerErrorEvidence,
} from "./revelacao-nas-cargas";

export * from "@playwright/test";
export { REVEALED_NAVIGATION_METHODS };

export const PENDING_BOX = 'div[hidden][id^="S:"]';

const CEILING_OF_REVELATION_MS = 15_000;

function evidenciaDoErroDeServidor(page: Page): Promise<ServerErrorEvidence> {
  return page.evaluate(() => {
    const digestsOfMarcador: string[] = [];
    const messagesOfMarcador: string[] = [];
    for (const marcador of Array.from(document.querySelectorAll("[data-dgst]"))) {
      const date = (marcador as HTMLElement).dataset;
      if (date.dgst) digestsOfMarcador.push(date.dgst);
      if (date.msg) messagesOfMarcador.push(date.msg);
    }
    return {
      digestsDoMarcador: digestsOfMarcador,
      mensagensDoMarcador: messagesOfMarcador,
      scripts: Array.from(document.scripts).map((script) => script.textContent ?? ""),
    };
  });
}

export async function waitForReveal(page: Page): Promise<void> {
  try {
    await page.waitForFunction((selector) => document.querySelector(selector) === null, PENDING_BOX, {
      polling: 50,
      timeout: CEILING_OF_REVELATION_MS,
    });
  } catch (error) {
    let evidence = EMPTY_ERROR_EVIDENCE;
    try {
      evidence = await evidenciaDoErroDeServidor(page);
    } catch {
      evidence = EMPTY_ERROR_EVIDENCE;
    }
    throw new Error(
      unrevealedBoxMessage({
        caixaPendente: PENDING_BOX,
        tetoMs: CEILING_OF_REVELATION_MS,
        url: page.url(),
        evidencia: evidence,
      }),
      { cause: error },
    );
  }
}

const withWait = new WeakSet<Page>();

export function waitForRevealOnLoads(page: Page): void {
  if (withWait.has(page)) return;
  withWait.add(page);
  wrapNavigation(page, () => waitForReveal(page));
}

export const test = base.extend({
  context: async ({ context, javaScriptEnabled }, provide) => {
    if (javaScriptEnabled !== false) context.on("page", waitForRevealOnLoads);
    await provide(context);
  },
  page: async ({ page, javaScriptEnabled }, provide) => {
    if (javaScriptEnabled !== false) waitForRevealOnLoads(page);
    await provide(page);
  },
});
