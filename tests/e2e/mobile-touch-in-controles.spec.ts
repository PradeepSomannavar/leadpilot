import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

const EVIDENCE = path.join(process.cwd(), "evidence", "celular-f4-casca");

const FLOOR_OF_TAP = 44;

test.describe.configure({ timeout: 120_000 });

const creds = readCredentials();

async function matches(
  page: Page,
  selector: string,
  points: Array<{ de: "centro" | "topo" | "base"; dy: number }>,
): Promise<boolean[]> {
  return page.locator(selector).evaluate(
    (el, pts) => {
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      return pts.map(({ de: of, dy }) => {
        const y = (of === "centro" ? r.top + r.height / 2 : of === "topo" ? r.top : r.bottom) + dy;
        const target = document.elementFromPoint(cx, y);
        return target !== null && (target === el || el.contains(target));
      });
    },
    points,
  );
}

async function alturas(page: Page, selector: string): Promise<Array<{ texto: string; h: number }>> {
  return page.locator(selector).evaluateAll((els) =>
    els
      .map((el) => ({ texto: (el.textContent ?? "").trim().slice(0, 40), h: el.getBoundingClientRect().height }))
      .filter((x) => x.h > 0),
  );
}

test.describe("on your cell phone, with your finger", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

  test("[P1] switch, menu, drawer, tab and search have finger target", async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await loginAsAdmin(page, creds);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    await page.goto("/app/settings/notifications");
    const switchValue = '[role="switch"][aria-label="Lead ganho via in_app"]';
    await expect(page.locator(switchValue)).toBeVisible({ timeout: 30_000 });
    const [n21, n24] = await matches(page, switchValue, [
      { de: "centro", dy: 21 },
      { de: "centro", dy: 24 },
    ]);
    expect(n21, "o toque 21 px abaixo do centro do interruptor não chega nele").toBe(true);
    expect(n24, "controle: a 24 px a área deste interruptor já devia ter acabado").toBe(false);
    await page.screenshot({ path: path.join(EVIDENCE, "01-interruptor.png") });

    await page.locator(switchValue).evaluate((el) => {
      const ul = document.createElement("ul");
      ul.id = "pilha-densa-e2e";
      ul.style.cssText =
        "position:fixed;top:160px;left:24px;width:300px;z-index:2147483647;margin:0;padding:16px;" +
        "list-style:none;display:flex;flex-direction:column;gap:8px;background:white;";
      for (const name of ["de cima", "de baixo"]) {
        const li = document.createElement("li");
        li.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;gap:12px;font-size:14px;line-height:20px;";
        const label = document.createElement("span");
        label.textContent = `Grupo ${name}`;
        const clone = el.cloneNode(true) as HTMLElement;
        clone.setAttribute("aria-label", `Grupo ${name}`);
        clone.dataset.pilha = name;
        li.append(label, clone);
        ul.append(li);
      }
      document.body.append(ul);
    });
    const stack = await page.evaluate(() => {
      const [top, bottom] = Array.from(document.querySelectorAll<HTMLElement>("#pilha-densa-e2e [data-pilha]"));
      if (!top || !bottom) throw new Error("a pilha densa não montou os dois interruptores");
      const rc = top.getBoundingClientRect();
      const rb = bottom.getBoundingClientRect();
      const cx = rc.left + rc.width / 2;
      const cy = rc.top + rc.height / 2;
      const who = (y: number) => {
        const target = document.elementFromPoint(cx, y);
        if (target === null) return "nada";
        if (top.contains(target)) return "de cima";
        if (bottom.contains(target)) return "de baixo";
        return "outro";
      };
      return {
        passo: rb.top + rb.height / 2 - cy,
        noCentroDoDeBaixo: who(rb.top + rb.height / 2),
        a21: who(cy + 21),
      };
    });
    await page.screenshot({ path: path.join(EVIDENCE, "01b-pilha-densa.png") });
    await page.evaluate(() => document.getElementById("pilha-densa-e2e")?.remove());
    expect(stack.noCentroDoDeBaixo, "a pilha densa não montou o interruptor de baixo").toBe("de baixo");
    expect(stack.passo, "passo entre interruptores empilhados abaixo de 44 px").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect(stack.a21, "o toque 21 px abaixo do centro do interruptor de cima caiu no de baixo").toBe("de cima");

    await page.getByRole("button", { name: "User menu" }).tap();
    const items = await alturas(page, '[role="menuitem"]');
    expect(items.length, "o menu do usuário não abriu").toBeGreaterThan(0);
    for (const { texto: text, h } of items) expect(h, `item de menu "${text}"`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    await page.screenshot({ path: path.join(EVIDENCE, "02-menu-do-usuario.png") });
    await page.keyboard.press("Escape");
    await expect(page.locator('[role="menu"]')).toHaveCount(0);

    await page.locator("nav[data-barra-inferior]").getByRole("button", { name: "More" }).tap();
    const gaveta = page.getByRole("dialog");
    await expect(gaveta).toBeVisible();
    const links = await alturas(page, '[role="dialog"] a[href]');
    expect(links.length, "a gaveta abriu sem links").toBeGreaterThan(0);
    for (const { texto: text, h } of links) expect(h, `link da gaveta "${text}"`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    for (const { texto: text, h } of await alturas(page, '[role="dialog"] h2 > button')) {
      expect(h, `cabeçalho de grupo "${text}"`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    }
    await page.screenshot({ path: path.join(EVIDENCE, "03-gaveta.png") });
    await page.keyboard.press("Escape");
    await expect(gaveta).toHaveCount(0);

    await page.goto("/app/team");
    const tab = '[role="tab"]:has-text("Atendimento")';
    await expect(page.locator(tab)).toBeVisible({ timeout: 30_000 });
    expect((await page.locator(tab).boundingBox())!.height).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    const [topLocal, base] = await matches(page, tab, [
      { de: "topo", dy: 2 },
      { de: "base", dy: -2 },
    ]);
    expect(topLocal, "a borda de cima da aba está cortada pela fila").toBe(true);
    expect(base, "a borda de baixo da aba está cortada pela fila").toBe(true);
    await page.screenshot({ path: path.join(EVIDENCE, "04-abas.png") });

    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("dialog");
    const field = search.getByRole("combobox");
    await expect(field).toBeVisible();
    await field.fill("x");
    const clean = search.getByRole("button", { name: "Clear", exact: true });
    const box = (await clean.boundingBox())!;
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(search, "tocar em Limpar fechou a busca").toBeVisible();
    await expect(field).toHaveValue("");
    await page.screenshot({ path: path.join(EVIDENCE, "05-busca-limpa.png") });
  });
});

test.describe("on the computer, with the mouse", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, locale: "pt-BR" });

  test("[P1] control: the menu item remains at its usual height", async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await loginAsAdmin(page, creds);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(false);

    await page.getByRole("button", { name: "User menu" }).click();
    const sair = page.getByRole("menuitem", { name: "Log out" });
    await expect(sair).toBeVisible();
    expect((await sair.boundingBox())!.height).toBeLessThan(FLOOR_OF_TAP);
    await page.screenshot({ path: path.join(EVIDENCE, "06-computador-menu.png") });
    await page.keyboard.press("Escape");
  });
});
