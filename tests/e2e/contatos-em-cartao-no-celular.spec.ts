import { randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, type Locator } from "./helpers/test";

import { admin, creds, expect, insertQaRecord, login, type Creds } from "./qa-l12-common";

const EVIDENCE = path.join(process.cwd(), "evidence", "contatos-em-cartao-no-celular-20261021");

const FLOOR_OF_TAP = 44;

const BRAND = `${Date.now()}`.slice(-7).replace(/\d/g, (d) => "bcdfghjklm".charAt(Number(d)));
const ANA = `Ana Cartao ${BRAND}`;
const BRUNO = `Bruno ${BRAND} Albuquerque de Vasconcelos Figueiredo`;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

async function measure(target: Locator) {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, height: r.height };
  });
}

test.describe("contacts on card on cell phone", () => {
  test.describe.configure({ timeout: 180_000 });

  let c: Creds;
  const contacts: string[] = [];

  test.beforeAll(async () => {
    c = creds();
    contacts.push(
      await insertQaRecord("contacts", {
        organization_id: c.org_id,
        name: ANA,
        email: `ana.cartao.${BRAND}@um-dominio-bem-comprido-de-teste.com.br`,
        phone_number: `+5511${randomInt(100000000, 1000000000)}`,
        tags: [`etiqueta-bem-comprida-${BRAND}`, `outra-etiqueta-longa-${BRAND}`],
      }),
    );
    contacts.push(await insertQaRecord("contacts", { organization_id: c.org_id, name: BRUNO, tags: [] }));
  });

  test.afterAll(async () => {
    if (contacts.length) await admin.from("contacts").delete().in("id", contacts);
  });

  test("[P1] fits on the screen, the finger reaches each action and the computer continues table", async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await login(page, c.users.agent!.email, c.password);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);

    await page.goto("/app/contacts");
    await page.getByPlaceholder("Search by name, email, or phone…").fill(BRAND);
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    const rowOfAna = rows.filter({ hasText: ANA });
    await page.screenshot({ path: path.join(EVIDENCE, "01-cartoes.png") });

    const scrollOfTable = await page
      .locator("table")
      .evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
    expect(scrollOfTable, "a caixa da tabela rola para o lado").toBeLessThanOrEqual(1);
    const scrollOfPage = await page.evaluate(
      () => document.body.scrollWidth - document.documentElement.clientWidth,
    );
    expect(scrollOfPage, "a página rola para o lado").toBeLessThanOrEqual(1);
    const scrollOfMain = await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth);
    expect(scrollOfMain, "o conteúdo rola para o lado dentro do <main>").toBeLessThanOrEqual(1);

    expect(await page.locator("thead").evaluate((el) => getComputedStyle(el).display)).toBe("none");
    for (const row of await rows.all()) {
      const r = await measure(row);
      expect(r.left, "cartão passa da borda esquerda").toBeGreaterThanOrEqual(15);
      expect(r.right, "cartão passa da borda direita").toBeLessThanOrEqual(375);
    }

    const nameOfAna = rowOfAna.getByRole("link", { name: ANA });
    expect((await measure(nameOfAna)).height).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    for (const label of [
      `Iniciar conversa com ${ANA} no Inbox`,
      `Editar contato ${ANA}`,
      `Excluir contato ${ANA}`,
    ]) {
      const r = await measure(rowOfAna.getByRole("button", { name: label }));
      expect(r.height, label).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      expect(r.width, label).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      expect(r.right, label).toBeLessThanOrEqual(375);
    }

    const boxOfAna = rowOfAna.getByRole("checkbox");
    const tap = await boxOfAna.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const matches = (x: number, y: number) => {
        const target = document.elementFromPoint(x, y);
        return target !== null && (target === el || el.contains(target));
      };
      return { cx, cy, acertos: [matches(cx - 20, cy), matches(cx + 20, cy), matches(cx, cy - 20), matches(cx, cy + 20)] };
    });
    expect(tap.acertos, "o toque a 20 px do centro da caixa (esq, dir, cima, baixo)").toEqual([
      true,
      true,
      true,
      true,
    ]);
    await page.touchscreen.tap(tap.cx + 20, tap.cy);
    await expect(boxOfAna).toHaveAttribute("aria-checked", "true");
    const bar = page.getByTestId("barra-de-contatos-em-lote");
    await expect(bar).toBeVisible();
    await page.getByTestId("lote-limpar").tap();
    await expect(bar).toHaveCount(0);

    const all = page.getByRole("button", { name: "Select all visible contacts" });
    expect((await measure(all)).height).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    await all.tap();
    await expect(bar).toBeVisible();
    for (const row of await rows.all()) {
      await expect(row.getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
    }
    await page.screenshot({ path: path.join(EVIDENCE, "02-todos-selecionados.png") });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.locator("thead")).toBeVisible();
    await expect(all).toBeHidden();
    const editInComputer = await measure(rowOfAna.getByRole("button", { name: `Editar contato ${ANA}` }));
    expect(editInComputer.height).toBe(36);
    await page.screenshot({ path: path.join(EVIDENCE, "03-computador-tabela.png") });

    await page.setViewportSize({ width: 390, height: 844 });
    await nameOfAna.tap();
    await page.waitForURL(new RegExp(`/app/contacts/${contacts[0]}`), { timeout: 30_000 });
  });
});
