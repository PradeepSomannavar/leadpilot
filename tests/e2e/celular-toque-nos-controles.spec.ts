import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const EVIDENCIA = path.join(process.cwd(), "evidence", "celular-f4-casca");

/** O piso de alvo de toque, o mesmo de `celular-cabe-na-tela.spec.ts`. */
const PISO_DE_TOQUE = 44;

test.describe.configure({ timeout: 120_000 });

const creds = lerCreds();

async function acerta(
  page: Page,
  seletor: string,
  pontos: Array<{ de: "centro" | "topo" | "base"; dy: number }>,
): Promise<boolean[]> {
  return page.locator(seletor).evaluate(
    (el, pts) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      return pts.map(({ de, dy }) => {
        const y = (de === "centro" ? r.top + r.height / 2 : de === "topo" ? r.top : r.bottom) + dy;
        const alvo = document.elementFromPoint(cx, y);
        return alvo !== null && (alvo === el || el.contains(alvo));
      });
    },
    pontos,
  );
}

async function alturas(page: Page, seletor: string): Promise<Array<{ texto: string; h: number }>> {
  return page.locator(seletor).evaluateAll((els) =>
    els
      .map((el) => ({ texto: (el.textContent ?? "").trim().slice(0, 40), h: el.getBoundingClientRect().height }))
      .filter((x) => x.h > 0),
  );
}

test.describe("no celular, com o dedo", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

  test("[P1] interruptor, menu, gaveta, aba e busca têm alvo de dedo", async ({ page }) => {
    mkdirSync(EVIDENCIA, { recursive: true });
    await loginComoAdmin(page, creds);
    // Sem toque emulado o `pointer-coarse:` não vale, e o caso mediria o mouse.
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    // 1. O interruptor in_app (o de e-mail é `disabled`: medir um controle morto
    //    não provaria nada).
    await page.goto("/app/settings/notifications");
    const interruptor = '[role="switch"][aria-label="Lead ganho via in_app"]';
    await expect(page.locator(interruptor)).toBeVisible({ timeout: 30_000 });
    const [a21, a24] = await acerta(page, interruptor, [
      { de: "centro", dy: 21 },
      { de: "centro", dy: 24 },
    ]);
    expect(a21, "o toque 21 px abaixo do centro do interruptor não chega nele").toBe(true);
    expect(a24, "controle: a 24 px a área deste interruptor já devia ter acabado").toBe(false);
    await page.screenshot({ path: path.join(EVIDENCIA, "01-interruptor.png") });

    await page.locator(interruptor).evaluate((el) => {
      const ul = document.createElement("ul");
      ul.id = "pilha-densa-e2e";
      ul.style.cssText =
        "position:fixed;top:160px;left:24px;width:300px;z-index:2147483647;margin:0;padding:16px;" +
        "list-style:none;display:flex;flex-direction:column;gap:8px;background:white;";
      for (const nome of ["de cima", "de baixo"]) {
        const li = document.createElement("li");
        // A linha de `GruposSheet`: `flex items-center justify-between gap-3`, com `text-sm`.
        li.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px;line-height:20px;";
        const rotulo = document.createElement("span");
        rotulo.textContent = `Grupo ${nome}`;
        const clone = el.cloneNode(true) as HTMLElement;
        clone.setAttribute("aria-label", `Grupo ${nome}`);
        clone.dataset.pilha = nome;
        li.append(rotulo, clone);
        ul.append(li);
      }
      document.body.append(ul);
    });
    const pilha = await page.evaluate(() => {
      const [cima, baixo] = Array.from(document.querySelectorAll<HTMLElement>("#pilha-densa-e2e [data-pilha]"));
      if (!cima || !baixo) throw new Error("a pilha densa não montou os dois interruptores");
      const rc = cima.getBoundingClientRect();
      const rb = baixo.getBoundingClientRect();
      const cx = rc.left + rc.width / 2;
      const cy = rc.top + rc.height / 2;
      const quem = (y: number) => {
        const alvo = document.elementFromPoint(cx, y);
        if (alvo === null) return "nada";
        if (cima.contains(alvo)) return "de cima";
        if (baixo.contains(alvo)) return "de baixo";
        return "outro";
      };
      return {
        passo: rb.top + rb.height / 2 - cy,
        noCentroDoDeBaixo: quem(rb.top + rb.height / 2),
        a21: quem(cy + 21),
      };
    });
    await page.screenshot({ path: path.join(EVIDENCIA, "01b-pilha-densa.png") });
    await page.evaluate(() => document.getElementById("pilha-densa-e2e")?.remove());
    // Presença: a pilha montou e o vizinho de baixo existe e pega o próprio centro.
    expect(pilha.noCentroDoDeBaixo, "a pilha densa não montou o interruptor de baixo").toBe("de baixo");
    expect(pilha.passo, "passo entre interruptores empilhados abaixo de 44 px").toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    expect(pilha.a21, "o toque 21 px abaixo do centro do interruptor de cima caiu no de baixo").toBe("de cima");

    // 2. O menu do usuário.
    await page.getByRole("button", { name: "User menu" }).tap();
    const itens = await alturas(page, '[role="menuitem"]');
    expect(itens.length, "o menu do usuário não abriu").toBeGreaterThan(0);
    for (const { texto, h } of itens) expect(h, `item de menu "${texto}"`).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    await page.screenshot({ path: path.join(EVIDENCIA, "02-menu-do-usuario.png") });
    await page.keyboard.press("Escape");
    await expect(page.locator('[role="menu"]')).toHaveCount(0);

    // 3. A gaveta "Mais" da barra de abas.
    await page.locator("nav[data-barra-inferior]").getByRole("button", { name: "More" }).tap();
    const gaveta = page.getByRole("dialog");
    await expect(gaveta).toBeVisible();
    const links = await alturas(page, '[role="dialog"] a[href]');
    expect(links.length, "a gaveta abriu sem links").toBeGreaterThan(0);
    for (const { texto, h } of links) expect(h, `link da gaveta "${texto}"`).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    for (const { texto, h } of await alturas(page, '[role="dialog"] h2 > button')) {
      expect(h, `cabeçalho de grupo "${texto}"`).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    }
    await page.screenshot({ path: path.join(EVIDENCIA, "03-gaveta.png") });
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);

    // 4. A aba, perto das bordas.
    await page.goto("/app/team");
    const aba = '[role="tab"]:has-text("Atendimento")';
    await expect(page.locator(aba)).toBeVisible({ timeout: 30_000 });
    expect((await page.locator(aba).boundingBox())!.height).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    const [topo, base] = await acerta(page, aba, [
      { de: "topo", dy: 2 },
      { de: "base", dy: -2 },
    ]);
    expect(topo, "a borda de cima da aba está cortada pela fila").toBe(true);
    expect(base, "a borda de baixo da aba está cortada pela fila").toBe(true);
    await page.screenshot({ path: path.join(EVIDENCIA, "04-abas.png") });

    // 5. A busca: "Limpar" não pode cair no X do diálogo.
    await page.keyboard.press("ControlOrMeta+k");
    const busca = page.getByRole("dialog");
    const campo = busca.getByRole("combobox");
    await expect(campo).toBeVisible();
    await campo.fill("x");
    const limpar = busca.getByRole("button", { name: "Clear", exact: true });
    const caixa = (await limpar.boundingBox())!;
    await page.touchscreen.tap(caixa.x + caixa.width / 2, caixa.y + caixa.height / 2);
    await expect(busca, "tocar em Limpar fechou a busca").toBeVisible();
    await expect(campo).toHaveValue("");
    await page.screenshot({ path: path.join(EVIDENCIA, "05-busca-limpa.png") });
  });
});

test.describe("no computador, com o mouse", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, locale: "pt-BR" });

  test("[P1] controle: o item de menu continua com a altura de sempre", async ({ page }) => {
    mkdirSync(EVIDENCIA, { recursive: true });
    await loginComoAdmin(page, creds);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(false);

    await page.getByRole("button", { name: "User menu" }).click();
    const sair = page.getByRole("menuitem", { name: "Log out" });
    await expect(sair).toBeVisible();
    // `py-1.5` em volta de `text-sm`: 32 px. Se o `pointer-coarse:` vazar para o
    // mouse, isto vira 44.
    expect((await sair.boundingBox())!.height).toBeLessThan(PISO_DE_TOQUE);
    await page.screenshot({ path: path.join(EVIDENCIA, "06-computador-menu.png") });
    await page.keyboard.press("Escape");
  });
});
