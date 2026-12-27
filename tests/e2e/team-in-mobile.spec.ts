import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, type Locator, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";
import { admin, creds, expect, insertQaRecord, type Creds } from "./qa-l12-common";

const EVIDENCE = path.join(process.cwd(), "evidence", "equipe-no-celular-20261023");

const FLOOR_OF_TAP = 44;
const WIDTH = 390;

const BRAND = `${Date.now()}`.slice(-7);
const INVITATION = `convite.celular.${BRAND}@um-dominio-bem-comprido-de-teste.com.br`;
const SUBJECT = `cel-${BRAND}`;
const LABEL = `etq-celular-${BRAND}`;

test.use({ viewport: { width: WIDTH, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

async function measure(target: Locator) {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, width: r.width, height: r.height };
  });
}

async function scrollOfMain(page: Page) {
  return page.locator("main").first().evaluate((m) => m.scrollWidth - m.clientWidth);
}

async function waitCard(table: Locator, name: string) {
  expect(
    await table.locator("thead").evaluate((el) => getComputedStyle(el).display),
    `${name}: o cabeçalho da tabela continua à vista`,
  ).toBe("none");
  const scroll = await table.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth);
  expect(scroll, `${name}: a tabela rola para o lado dentro da própria caixa`).toBeLessThanOrEqual(1);
}

async function waitTargetInScreen(target: Locator, name: string) {
  const r = await measure(target);
  expect(r.height, `${name}: altura`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
  expect(r.width, `${name}: largura`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
  expect(r.left, `${name}: passa da borda esquerda`).toBeGreaterThanOrEqual(0);
  expect(r.right, `${name}: passa da borda direita`).toBeLessThanOrEqual(WIDTH);
}

test.describe("take care of the team via cell phone", () => {
  test.describe.configure({ timeout: 180_000 });

  let c: Creds;
  let invitationId = "";
  let orderId = "";
  let contactId = "";

  test.beforeAll(async () => {
    readCredentials();
    c = creds();
    invitationId = await insertQaRecord("team_invites", {
      organization_id: c.org_id,
      email: INVITATION,
      role: "agent",
      email_dispatched: false,
      expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    });
    orderId = await insertQaRecord("lgpd_requests", {
      organization_id: c.org_id,
      request_type: "data_request",
      source: "manual",
      external_customer_id: SUBJECT,
      status: "completed",
      completed_at: new Date().toISOString(),
      due_at: "2001-01-02T12:00:00Z",
    });
    contactId = await insertQaRecord("contacts", {
      organization_id: c.org_id,
      name: `Etiqueta Celular ${BRAND}`,
      tags: [LABEL],
    });
  });

  test.afterAll(async () => {
    const failures: string[] = [];
    for (const [table, id] of [
      ["team_invites", invitationId],
      ["lgpd_requests", orderId],
      ["contacts", contactId],
    ] as const) {
      if (!id) continue;
      const { data: date, error } = await admin.from(table).delete().eq("id", id).select("id");
      if (error) failures.push(`${table} ${id}: ${error.message}`);
      else if (date?.length !== 1) failures.push(`${table} ${id}: ${date?.length ?? 0} linha(s) apagada(s)`);
    }
    if (failures.length > 0) throw new Error(`limpeza da spec não saiu: ${failures.join("; ")}`);
  });

  test("[P1] team, duty, LGPD and labels fit within 390px and actions are within reach", async ({ page }) => {
    mkdirSync(EVIDENCE, { recursive: true });
    await loginAsAdmin(page, readCredentials());
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const emailOfAgent = c.users.agent!.email;

    await page.goto("/app/team");
    const panel = page.getByRole("tabpanel");
    const members = panel.locator("table").first();
    const rowOfAgent = members.locator("tbody tr").filter({ hasText: emailOfAgent });
    await expect(rowOfAgent).toBeVisible({ timeout: 30_000 });
    expect(await scrollOfMain(page), "membros: o <main> rola para o lado").toBeLessThanOrEqual(1);
    await waitCard(members, "membros");
    await waitTargetInScreen(rowOfAgent.getByRole("button", { name: "Actions" }), "membros: ⋯");

    const invitations = panel.locator("section").filter({ hasText: "Invitations" }).locator("table");
    const rowOfInvitation = invitations.locator("tbody tr").filter({ hasText: INVITATION });
    await expect(rowOfInvitation).toBeVisible({ timeout: 30_000 });
    await waitCard(invitations, "convites");
    await waitTargetInScreen(rowOfInvitation.getByRole("button", { name: "Copy link" }), "convites: Copiar link");
    await waitTargetInScreen(rowOfInvitation.getByRole("button", { name: "Actions" }), "convites: ⋯");
    await page.screenshot({ path: path.join(EVIDENCE, "01-membros-e-convites.png"), fullPage: true });

    await page.getByRole("tab", { name: "Support" }).click();
    await expect(page.getByTestId("atendentes-e-horarios")).toBeVisible({ timeout: 20_000 });
    const attendants = page.getByRole("tabpanel").locator("table");
    const attendant = attendants.locator("tbody tr").filter({ hasText: emailOfAgent });
    await expect(attendant).toBeVisible({ timeout: 20_000 });
    expect(await scrollOfMain(page), "atendimento: o <main> rola para o lado").toBeLessThanOrEqual(1);
    await waitCard(attendants, "atendimento");
    const key = await measure(attendant.getByRole("switch", { name: /^Disponibilidade de / }));
    expect(key.left, "o interruptor passa da borda esquerda").toBeGreaterThanOrEqual(0);
    expect(key.right, "o interruptor passa da borda direita").toBeLessThanOrEqual(WIDTH);
    const edit = attendant.getByRole("button", { name: /^Editar horário de / });
    await waitTargetInScreen(edit, "Editar horário");
    await page.screenshot({ path: path.join(EVIDENCE, "02-atendimento.png"), fullPage: true });

    await edit.tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    if ((await dialog.getByTestId("janela").count()) === 0) {
      await dialog.getByRole("button", { name: "Add window" }).tap();
    }
    const window = dialog.getByTestId("janela").first();
    await expect(window).toBeVisible();
    const boxOfWindow = await measure(window);
    expect(await window.evaluate((el) => el.scrollWidth - el.clientWidth), "a linha da janela estoura").toBeLessThanOrEqual(
      1,
    );
    expect(
      (await measure(window.getByRole("button", { name: "Remove window" }))).right,
      "a lixeira passa da borda da linha da janela",
    ).toBeLessThanOrEqual(boxOfWindow.right + 1);
    await page.screenshot({ path: path.join(EVIDENCE, "03-editor-de-horario.png") });
    await dialog.getByRole("button", { name: "Cancel" }).tap();
    await expect(dialog).toBeHidden();

    await page.goto("/app/lgpd/requests");
    const orders = page.locator("table").first();
    const order = orders.locator("tbody tr").filter({ hasText: SUBJECT });
    await expect(order).toBeVisible({ timeout: 30_000 });
    expect(await scrollOfMain(page), "LGPD: o <main> rola para o lado").toBeLessThanOrEqual(1);
    await waitCard(orders, "LGPD");
    await waitTargetInScreen(order.getByRole("link", { name: "View" }), "LGPD: Ver");
    await page.screenshot({ path: path.join(EVIDENCE, "04-lgpd.png"), fullPage: true });

    await page.goto(`/app/settings/tags?busca=${LABEL}`);
    const label = page.locator("tbody tr").filter({ hasText: LABEL });
    await expect(label).toBeVisible({ timeout: 30_000 });
    expect(await scrollOfMain(page), "etiquetas: o <main> rola para o lado").toBeLessThanOrEqual(1);
    for (const action of ["Color", "Rename", "Merge", "Delete"]) {
      const r = await measure(label.getByRole("button", { name: action, exact: true }));
      expect(r.right, `etiquetas: «${action}» cortado pela direita`).toBeLessThanOrEqual(WIDTH);
      expect(r.height, `etiquetas: «${action}» altura`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    }
    await page.screenshot({ path: path.join(EVIDENCE, "05-etiquetas.png"), fullPage: true });

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole("columnheader", { name: "Leads" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Agent rules" })).toBeVisible();
  });
});
