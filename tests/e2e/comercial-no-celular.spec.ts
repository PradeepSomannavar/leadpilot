import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import { test, type Locator, type Page } from "./helpers/test";
import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

import { admin, creds, expect, insertQaRecord, type Creds } from "./qa-l12-common";

const FLOOR_OF_TAP = 44;
const BORDER_RIGHT = 375;

const BRAND = `${Date.now()}`.slice(-7);
const CONTACT = `Cliente Comercial ${BRAND}`;
const TITULO = `Proposta de reforma completa da cozinha e da área de serviço ${BRAND}`;
const LAUNCH = `Aluguel da sala ${BRAND}`;
const KEY_MODULE = "MODULO_PROPOSTAS";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

async function measure(target: Locator) {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height };
  });
}

async function withoutScrollInMain(page: Page, screen: string) {
  const scroll = await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth);
  expect(scroll, `${screen}: o conteúdo rola para o lado dentro do <main>`).toBeLessThanOrEqual(1);
}

async function insideOfScreen(target: Locator, label: string) {
  const r = await measure(target);
  expect(r.left, `${label} passa da borda esquerda`).toBeGreaterThanOrEqual(15);
  expect(r.right, `${label} passa da borda direita`).toBeLessThanOrEqual(BORDER_RIGHT);
}

test.describe("sales and money on mobile", () => {
  test.describe.configure({ timeout: 300_000 });

  let c: Creds;
  let moduleBefore: string | null = null;
  let proposalsBefore: unknown;
  const ids = { contato: "", negocio: "", proposta: "", demanda: "", conta: "", lancamento: "" };

  test.beforeAll(async () => {
    c = creds();

    execFileSync("npx", ["tsx", "scripts/seed-e2e-radar.ts"], { stdio: "inherit" });

    const mod = await admin.from("platform_config").select("valor").eq("chave", KEY_MODULE).maybeSingle();
    if (mod.error) throw mod.error;
    moduleBefore = (mod.data?.valor as string | null) ?? null;
    const call = await admin
      .from("platform_config")
      .upsert({ chave: KEY_MODULE, valor: "ligado", eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" });
    if (call.error) throw call.error;

    const org = await admin.from("organizations").select("settings").eq("id", c.org_id).single();
    if (org.error) throw org.error;
    const settings = (org.data.settings ?? {}) as Record<string, unknown>;
    proposalsBefore = settings.proposals;
    const previous = (settings.proposals ?? {}) as Record<string, unknown>;
    const capacity = await admin
      .from("organizations")
      .update({ settings: { ...settings, proposals: { ...previous, enabled: true } } })
      .eq("id", c.org_id);
    if (capacity.error) throw capacity.error;

    const pipeline = await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", c.org_id)
      .eq("is_default", true)
      .single();
    if (pipeline.error) throw pipeline.error;
    const stage = await admin
      .from("crm_stages")
      .select("id")
      .eq("pipeline_id", pipeline.data.id)
      .eq("is_archived", false)
      .order("position")
      .limit(1)
      .single();
    if (stage.error) throw stage.error;

    ids.contato = await insertQaRecord("contacts", { organization_id: c.org_id, name: CONTACT, tags: [] });
    ids.negocio = await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipeline.data.id,
      stage_id: stage.data.id,
      contact_id: ids.contato,
      title: `Negócio ${BRAND}`,
      position_in_stage: 9000,
      source: "manual",
    });
    ids.proposta = await insertQaRecord("crm_proposals", {
      organization_id: c.org_id,
      lead_id: ids.negocio,
      contact_id: ids.contato,
      status: "enviada",
      titulo: TITULO,
      total_cents: 1_250_000,
      numero: 9000 + (Number(BRAND) % 999),
      ano: 2026,
      sent_at: new Date().toISOString(),
    });
    ids.demanda = await insertQaRecord("demandas", {
      organization_id: c.org_id,
      contact_id: ids.contato,
      lead_id: ids.negocio,
      origem: "manual",
      aberta_em: new Date(Date.now() - 30 * 24 * 3_600_000).toISOString(),
    });
    ids.conta = await insertQaRecord("financial_accounts", { organization_id: c.org_id, name: `Caixa ${BRAND}` });
    ids.lancamento = await insertQaRecord("financial_entries", {
      organization_id: c.org_id,
      account_id: ids.conta,
      direction: "out",
      amount_cents: 120_000,
      description: LAUNCH,
      status: "pending",
      origin: "manual",
    });
  });

  test.afterAll(async () => {
    const errors: string[] = [];
    const checks = (step: string, res: { error: { message: string } | null }) => {
      if (res.error) errors.push(`${step}: ${res.error.message}`);
    };

    if (ids.lancamento) checks("apagar lançamento", await admin.from("financial_entries").delete().eq("id", ids.lancamento));
    if (ids.conta) checks("apagar conta", await admin.from("financial_accounts").delete().eq("id", ids.conta));
    if (ids.demanda) checks("apagar demanda", await admin.from("demandas").delete().eq("id", ids.demanda));
    if (ids.proposta) checks("apagar proposta", await admin.from("crm_proposals").delete().eq("id", ids.proposta));
    if (ids.negocio) checks("apagar negócio", await admin.from("crm_leads").delete().eq("id", ids.negocio));
    if (ids.contato) checks("apagar contato", await admin.from("contacts").delete().eq("id", ids.contato));

    const org = await admin.from("organizations").select("settings").eq("id", c.org_id).single();
    checks("ler organizations.settings para devolver", org);
    if (!org.error) {
      const { proposals: enabled, ...rest } = (org.data.settings ?? {}) as Record<string, unknown>;
      const returned = proposalsBefore === undefined ? rest : { ...rest, proposals: proposalsBefore };
      checks("devolver organizations.settings", await admin.from("organizations").update({ settings: returned }).eq("id", c.org_id));
    }
    if (moduleBefore === null) {
      checks("devolver platform_config", await admin.from("platform_config").delete().eq("chave", KEY_MODULE));
    } else {
      checks(
        "devolver platform_config",
        await admin
          .from("platform_config")
          .upsert({ chave: KEY_MODULE, valor: moduleBefore, eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" }),
      );
    }

    if (errors.length > 0) throw new Error(`a limpeza da spec deixou dado para trás:\n${errors.join("\n")}`);
  });

  test("[P1] the manager reaches each sales action and money on his cell phone", async ({ page }, info) => {
    await loginAsAdmin(page, readCredentials());
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const photo = async (name: string) =>
      info.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.goto("/app/connections");
    const connect = page.getByRole("button", { name: "Connect new WhatsApp" });
    await expect(connect).toBeVisible({ timeout: 30_000 });
    await withoutScrollInMain(page, "Connections");
    await insideOfScreen(connect, "Connect new WhatsApp");
    await insideOfScreen(page.getByRole("button", { name: "Schedule pause" }), "Schedule pause");
    const responsible = page.getByRole("link", { name: "Configure owners by number" });
    expect((await measure(responsible)).height, "link de responsáveis").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    await photo("01-conexoes");

    await page.goto("/app/webhooks");
    const queue = page.getByRole("tablist").first();
    await expect(queue.getByRole("tab")).toHaveCount(4, { timeout: 30_000 });
    expect(await queue.evaluate((el) => el.scrollWidth - el.clientWidth), "a fila de abas rola por dentro").toBeLessThanOrEqual(1);
    for (const tab of await queue.getByRole("tab").all()) {
      const name = (await tab.textContent()) ?? "aba";
      await insideOfScreen(tab, name);
      const tap = await tab.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const isTab = (target: Element | null) => target !== null && (target === el || el.contains(target));
        return { borda: isTab(document.elementFromPoint(x, r.top + 3)), acima: isTab(document.elementFromPoint(x, r.top - 1)) };
      });
      expect(tap.acima, `${name}: controle — 1px acima da aba ainda acerta a aba`).toBe(false);
      expect(tap.borda, `${name}: a borda de cima não recebe o toque`).toBe(true);
    }
    await expect(page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ })).toBeVisible({ timeout: 30_000 });
    await withoutScrollInMain(page, "Webhooks");
    await photo("02-webhooks");

    await page.goto("/app/radar");
    const radar = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8")) as {
      radar: { at_risk_title: string };
    };
    const item = page.getByTestId("radar-item").filter({ hasText: radar.radar.at_risk_title });
    await expect(item).toBeVisible({ timeout: 30_000 });
    await insideOfScreen(item.getByTestId("radar-claim"), "Take over");
    const titulo = item.getByText(radar.radar.at_risk_title, { exact: true });
    expect((await measure(titulo)).width, "o título do item espremido pelos botões").toBeGreaterThanOrEqual(150);
    const withoutStep = page.getByTestId("radar-sem-passo-link").first();
    await expect(withoutStep).toBeVisible();
    expect((await measure(withoutStep)).height, "link da lista sem próximo passo").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    await withoutScrollInMain(page, "Radar");
    await photo("03-radar");

    await page.goto("/app/proposals");
    const linkOfProposal = page.getByRole("link", { name: TITULO });
    await expect(linkOfProposal).toBeVisible({ timeout: 30_000 });
    expect(await page.locator("thead").evaluate((el) => getComputedStyle(el).display)).toBe("none");
    const box = await page
      .locator("table")
      .evaluate((table) => table.parentElement!.scrollWidth - table.parentElement!.clientWidth);
    expect(box, "a caixa da tabela de propostas rola para o lado").toBeLessThanOrEqual(1);
    const firstBox = await linkOfProposal.evaluate((el) => el.getClientRects()[0]?.height ?? 0);
    expect(firstBox, "a caixa do link do título da proposta").toBeGreaterThanOrEqual(FLOOR_OF_TAP);
    expect((await measure(linkOfProposal)).right).toBeLessThanOrEqual(BORDER_RIGHT);
    await withoutScrollInMain(page, "Proposals");
    await photo("04-propostas");

    await page.goto(`/app/proposals/${ids.proposta}`);
    const accept = page.getByRole("button", { name: "Mark as accepted" });
    await expect(accept).toBeVisible({ timeout: 30_000 });
    for (const label of ["Mark as accepted", "Mark as declined", "Review this proposal"]) {
      await insideOfScreen(page.getByRole("button", { name: label }), label);
    }
    await withoutScrollInMain(page, "Detalhe da proposta");
    await photo("05-proposta-enviada");

    await page.goto("/app/ads/meta");
    await expect(page.getByRole("heading", { name: "Meta Ads" })).toBeVisible({ timeout: 30_000 });
    await withoutScrollInMain(page, "Meta Ads");
    await photo("06-meta-ads");

    await page.goto("/app/faturamento");
    const pay = page.getByTestId(`pagar-${ids.lancamento}`);
    await expect(pay).toBeVisible({ timeout: 30_000 });
    const row = page.locator("tr").filter({ has: pay });
    expect(await row.evaluate((el) => getComputedStyle(el).display)).toBe("flex");
    const removes = row.getByRole("button", { name: "Remove entry" });
    const p = await measure(pay);
    const x = await measure(removes);
    for (const [label, boxOfButton] of [["Pay", p], ["×", x]] as const) {
      expect(boxOfButton.height, `${label}: altura`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      expect(boxOfButton.width, `${label}: largura`).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
      expect(boxOfButton.right, `${label}: fora da tela`).toBeLessThanOrEqual(BORDER_RIGHT);
    }
    expect(p.right, "Pagar invade o ×").toBeLessThanOrEqual(x.left);
    await withoutScrollInMain(page, "Revenue");
    await photo("07-faturamento");

    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await row.evaluate((el) => getComputedStyle(el).display)).toBe("table-row");
    expect((await measure(pay)).height, "Pagar no computador").toBeLessThan(FLOOR_OF_TAP);
  });
});
