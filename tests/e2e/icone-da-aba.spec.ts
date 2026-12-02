import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, expect, test, type Browser } from "./helpers/test";

import { lerCreds, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";
import { montarPng } from "../helpers/png-sintetico";

const EVIDENCE = path.join(process.cwd(), "evidence", "icone-da-aba");

function evidence(name: string): string {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return path.join(EVIDENCE, name);
}

function pngSolido(side: number, [r, g, b]: [number, number, number]): Buffer {
  const rgba = new Uint8Array(side * side * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 0xff;
  }
  return Buffer.from(montarPng(side, side, rgba));
}

const PNG_OF_ICON = pngSolido(64, [0x0f, 0x76, 0x6e]);

const URL_OF_FILE =
  /\/storage\/v1\/object\/public\/brand-logos\/platform\/[0-9a-f-]{36}\.png$/;

async function iconOfLoginDeslogado(browser: Browser, name: string): Promise<string> {
  const context = await browser.newContext();
  context.on("page", esperarARevelacaoNasCargas);
  try {
    const pageLocal = await context.newPage();
    await pageLocal.goto("/login");
    const links = pageLocal.locator('link[rel~="icon"]');
    await expect(links, "o <head> do /login tem de declarar UM ícone, não dois").toHaveCount(1);
    const href = await links.getAttribute("href");
    expect(href, "o <link rel=icon> do /login veio sem href").toBeTruthy();
    await pageLocal.screenshot({ path: evidence(name) });
    return new URL(href ?? "", pageLocal.url()).toString();
  } finally {
    await context.close();
  }
}

test.describe("the tab icon clicked on /admin/marca reaches the tab", () => {
  test.beforeAll(async () => {
    await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  });

  test("going up changes the /login icon, removing returns the drawn one", async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);

    const before = await iconOfLoginDeslogado(browser, "1-login-antes.png");
    expect(new URL(before).pathname, "precondição: o /login já chega com ícone subido").toBe(
      "/icon",
    );

    await loginComoDono(page, lerCreds());
    await page.goto("/admin/marca");

    let recorded = false;
    try {
      await expect(
        page.locator("[data-campo-de-logo='instalacao'][data-hidratado]"),
        "o formulário de marca não hidratou — pôr o arquivo agora não dispara nada",
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("[data-previa-do-icone]")).toHaveAttribute(
        "data-previa-do-icone",
        "desenhado",
      );

      recorded = true;
      const write = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/v1/marca/logo" &&
          r.request().method() === "POST",
      );
      await page.locator("#icone-da-aba").setInputFiles({
        name: "icone.png",
        mimeType: "image/png",
        buffer: PNG_OF_ICON,
      });
      const responseOfSubida = await write;
      expect(responseOfSubida.status(), "a rota do ícone recusou o que a tela subiu").toBe(200);
      const bodyOfSubida = (await responseOfSubida.json()) as { data?: { logo_url?: string | null } };
      const urlRecorded = bodyOfSubida.data?.logo_url ?? null;
      expect(
        urlRecorded,
        "a rota respondeu 200 sem devolver a URL do arquivo que diz ter gravado",
      ).toMatch(URL_OF_FILE);
      await expect(page.getByText("Tab icon updated.")).toBeVisible({ timeout: 15_000 });
      const preview = page.locator('[data-previa-do-icone="arquivo"] img');
      await expect(preview, "o toast disse atualizado, mas a prévia não trocou").toHaveAttribute(
        "src",
        urlRecorded as string,
      );
      await page.screenshot({ path: evidence("2-admin-marca-previa.png"), fullPage: true });

      const after = await iconOfLoginDeslogado(browser, "3-login-com-icone.png");
      expect(after, "o /login não passou a apontar para o arquivo subido").toMatch(
        URL_OF_FILE,
      );
      const response = await page.request.get(after);
      expect(response.status(), `GET ${after}`).toBe(200);
      expect(
        Buffer.from(await response.body()).equals(PNG_OF_ICON),
        "o bucket serviu bytes diferentes dos que a tela subiu",
      ).toBe(true);

      const removal = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/v1/marca/logo" &&
          r.request().method() === "DELETE",
      );
      await page.getByRole("button", { name: "Remove icon", exact: true }).click();
      const responseOfRemoval = await removal;
      expect(responseOfRemoval.status(), "a rota do ícone recusou a remoção").toBe(200);
      await expect(page.getByText("Tab icon removed.")).toBeVisible({ timeout: 15_000 });
      recorded = false;
      await expect(page.locator("[data-previa-do-icone]")).toHaveAttribute(
        "data-previa-do-icone",
        "desenhado",
      );
      const removed = await iconOfLoginDeslogado(browser, "4-login-depois-de-remover.png");
      expect(new URL(removed).pathname, "remover não devolveu o /login ao /icon").toBe("/icon");
    } finally {
      if (recorded) {
        await page.request.delete("/api/v1/marca/logo?escopo=instalacao&peca=icone");
      }
    }
  });
});
