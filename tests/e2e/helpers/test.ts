import { test as base, type Page } from "@playwright/test";

import {
  EVIDENCIA_DE_ERRO_VAZIA,
  embrulharANavegacao,
  METODOS_DE_NAVEGACAO_REVELADOS,
  mensagemDaCaixaNaoRevelada,
  type EvidenciaDoErroDeServidor,
} from "./revelacao-nas-cargas";

export * from "@playwright/test";
export { METODOS_DE_NAVEGACAO_REVELADOS };

export const CAIXA_PENDENTE = 'div[hidden][id^="S:"]';

const CEILING_OF_REVELATION_MS = 15_000;

function evidenciaDoErroDeServidor(page: Page): Promise<EvidenciaDoErroDeServidor> {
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

export async function esperarARevelacao(page: Page): Promise<void> {
  try {
    await page.waitForFunction((selector) => document.querySelector(selector) === null, CAIXA_PENDENTE, {
      polling: 50,
      timeout: CEILING_OF_REVELATION_MS,
    });
  } catch (error) {
    let evidence = EVIDENCIA_DE_ERRO_VAZIA;
    try {
      evidence = await evidenciaDoErroDeServidor(page);
    } catch {
      evidence = EVIDENCIA_DE_ERRO_VAZIA;
    }
    throw new Error(
      mensagemDaCaixaNaoRevelada({
        caixaPendente: CAIXA_PENDENTE,
        tetoMs: CEILING_OF_REVELATION_MS,
        url: page.url(),
        evidencia: evidence,
      }),
      { cause: error },
    );
  }
}

const withWait = new WeakSet<Page>();

export function esperarARevelacaoNasCargas(page: Page): void {
  if (withWait.has(page)) return;
  withWait.add(page);
  embrulharANavegacao(page, () => esperarARevelacao(page));
}

export const test = base.extend({
  context: async ({ context, javaScriptEnabled }, provide) => {
    if (javaScriptEnabled !== false) context.on("page", esperarARevelacaoNasCargas);
    await provide(context);
  },
  page: async ({ page, javaScriptEnabled }, provide) => {
    if (javaScriptEnabled !== false) esperarARevelacaoNasCargas(page);
    await provide(page);
  },
});
