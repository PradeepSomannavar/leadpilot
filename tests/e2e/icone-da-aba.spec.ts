import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, expect, test, type Browser } from "./helpers/test";

import { lerCreds, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";
import { montarPng } from "../helpers/png-sintetico";

const EVIDENCIA = path.join(process.cwd(), "evidence", "icone-da-aba");

function evidencia(nome: string): string {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return path.join(EVIDENCIA, nome);
}

/** PNG 64×64 de uma cor só — bytes conhecidos para comparar com o que o bucket serve. */
function pngSolido(lado: number, [r, g, b]: [number, number, number]): Buffer {
  const rgba = new Uint8Array(lado * lado * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 0xff;
  }
  return Buffer.from(montarPng(lado, lado, rgba));
}

const PNG_DO_ICONE = pngSolido(64, [0x0f, 0x76, 0x6e]);

const URL_DO_ARQUIVO =
  /\/storage\/v1\/object\/public\/brand-logos\/platform\/[0-9a-f-]{36}\.png$/;

/** O `href` do ÚNICO `<link rel=icon>` do `/login`, visto por quem não entrou. */
async function iconeDoLoginDeslogado(browser: Browser, nome: string): Promise<string> {
  const contexto = await browser.newContext();
  contexto.on("page", esperarARevelacaoNasCargas);
  try {
    const pagina = await contexto.newPage();
    await pagina.goto("/login");
    // Sem escopo em `head`: com metadata em streaming o Next pode emitir o link
    // no corpo. `toHaveCount` re-tenta até o streaming terminar.
    const links = pagina.locator('link[rel~="icon"]');
    await expect(links, "o <head> do /login tem de declarar UM ícone, não dois").toHaveCount(1);
    const href = await links.getAttribute("href");
    expect(href, "o <link rel=icon> do /login veio sem href").toBeTruthy();
    await pagina.screenshot({ path: evidencia(nome) });
    return new URL(href ?? "", pagina.url()).toString();
  } finally {
    await contexto.close();
  }
}

test.describe("o ícone da aba subido em /admin/marca chega à aba", () => {
  test.beforeAll(async () => {
    await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  });

  test("subir troca o ícone do /login, remover devolve o desenhado", async ({
    page,
    browser,
  }) => {
    // Um login com TOTP (que pode esperar a janela virar) + duas subidas de tela
    // + duas sessões deslogadas: não cabe no teto padrão.
    test.setTimeout(120_000);

    // (1) Precondição: nenhuma spec anterior deixou ícone gravado.
    const antes = await iconeDoLoginDeslogado(browser, "1-login-antes.png");
    expect(new URL(antes).pathname, "precondição: o /login já chega com ícone subido").toBe(
      "/icon",
    );

    await loginComoDono(page, lerCreds());
    await page.goto("/admin/marca");

    let gravado = false;
    try {
      await expect(
        page.locator("[data-campo-de-logo='instalacao'][data-hidratado]"),
        "o formulário de marca não hidratou — pôr o arquivo agora não dispara nada",
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("[data-previa-do-icone]")).toHaveAttribute(
        "data-previa-do-icone",
        "desenhado",
      );

      gravado = true;
      const escrita = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/v1/marca/logo" &&
          r.request().method() === "POST",
      );
      await page.locator("#icone-da-aba").setInputFiles({
        name: "icone.png",
        mimeType: "image/png",
        buffer: PNG_DO_ICONE,
      });
      const respostaDaSubida = await escrita;
      expect(respostaDaSubida.status(), "a rota do ícone recusou o que a tela subiu").toBe(200);
      const corpoDaSubida = (await respostaDaSubida.json()) as { data?: { logo_url?: string | null } };
      const urlGravada = corpoDaSubida.data?.logo_url ?? null;
      expect(
        urlGravada,
        "a rota respondeu 200 sem devolver a URL do arquivo que diz ter gravado",
      ).toMatch(URL_DO_ARQUIVO);
      await expect(page.getByText("Tab icon updated.")).toBeVisible({ timeout: 15_000 });
      const previa = page.locator('[data-previa-do-icone="arquivo"] img');
      await expect(previa, "o toast disse atualizado, mas a prévia não trocou").toHaveAttribute(
        "src",
        urlGravada as string,
      );
      await page.screenshot({ path: evidencia("2-admin-marca-previa.png"), fullPage: true });

      // (3) Quem NÃO entrou vê o arquivo na aba — e o arquivo é o que subiu.
      const depois = await iconeDoLoginDeslogado(browser, "3-login-com-icone.png");
      expect(depois, "o /login não passou a apontar para o arquivo subido").toMatch(
        URL_DO_ARQUIVO,
      );
      const resposta = await page.request.get(depois);
      expect(resposta.status(), `GET ${depois}`).toBe(200);
      expect(
        Buffer.from(await resposta.body()).equals(PNG_DO_ICONE),
        "o bucket serviu bytes diferentes dos que a tela subiu",
      ).toBe(true);

      const remocao = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/v1/marca/logo" &&
          r.request().method() === "DELETE",
      );
      await page.getByRole("button", { name: "Remove icon", exact: true }).click();
      const respostaDaRemocao = await remocao;
      expect(respostaDaRemocao.status(), "a rota do ícone recusou a remoção").toBe(200);
      await expect(page.getByText("Tab icon removed.")).toBeVisible({ timeout: 15_000 });
      gravado = false;
      await expect(page.locator("[data-previa-do-icone]")).toHaveAttribute(
        "data-previa-do-icone",
        "desenhado",
      );
      const removido = await iconeDoLoginDeslogado(browser, "4-login-depois-de-remover.png");
      expect(new URL(removido).pathname, "remover não devolveu o /login ao /icon").toBe("/icon");
    } finally {
      // Estouro no meio não pode deixar favicon gravado para as specs seguintes
      // do mesmo banco. Pela rota, com a sessão aal2 deste contexto.
      if (gravado) {
        await page.request.delete("/api/v1/marca/logo?escopo=instalacao&peca=icone");
      }
    }
  });
});
