import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";
import { admin, creds as credsDaOrganizacao, insertQaRecord } from "./qa-l12-common";

const EVIDENCE = path.join(process.cwd(), "evidence", "mobile-almost-native-20261005");
mkdirSync(EVIDENCE, { recursive: true });

test.describe.configure({ timeout: 180_000 });

const FLOOR_OF_TAP = 44;

const LARGURAS = [360, 390] as const;

const SURFACES = [
  { rota: "/app/inbox", nome: "inbox" },
  { rota: "/app/kanban", nome: "funis" },
  { rota: "/app/agenda", nome: "agenda" },
  { rota: "/app/metrics", nome: "painel" },
  { rota: "/app/activities", nome: "relatorios" },
] as const;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const BRAND = `${Date.now()}`.slice(-7);
const dealsSemeados: string[] = [];
const stagesSemeadas: string[] = [];
const conversationsSemeadas: string[] = [];
const contactsSemeados: string[] = [];
const channelsSemeados: string[] = [];

function dayOfMonthThatComes(): string {
  const today = new Date();
  return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 15))
    .toISOString()
    .slice(0, 10);
}

test.beforeAll(async () => {
  const c = credsDaOrganizacao();
  const ownerId = c.users.admin!.id;

  const { data: pipeline, error: errorOfPipeline } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", c.org_id)
    .eq("is_archived", false)
    .order("is_default", { ascending: false })
    .order("position", { ascending: true })
    .limit(1)
    .single();
  if (errorOfPipeline || !pipeline) throw new Error(`funil padrão: ${errorOfPipeline?.message ?? "nenhum"}`);
  const pipelineId = (pipeline as { id: string }).id;

  const stageWithChance = await insertQaRecord("crm_stages", {
    organization_id: c.org_id,
    pipeline_id: pipelineId,
    name: `Previsao ${BRAND}`,
    slug: `previsao-${BRAND}`,
    position: 999_999,
    win_probability: 50,
  });
  stagesSemeadas.push(stageWithChance);

  const { data: gains } = await admin
    .from("crm_stages")
    .select("id")
    .eq("pipeline_id", pipelineId)
    .eq("is_won", true)
    .eq("is_archived", false)
    .maybeSingle();
  let stageGains = (gains as { id: string } | null)?.id;
  if (!stageGains) {
    stageGains = await insertQaRecord("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      name: `Ganho ${BRAND}`,
      slug: `ganho-${BRAND}`,
      position: 1_000_000,
      is_won: true,
    });
    stagesSemeadas.push(stageGains);
  }

  dealsSemeados.push(
    await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      stage_id: stageWithChance,
      title: `Previsao no celular ${BRAND}`,
      value_cents: 123_456_789,
      currency: "BRL",
      expected_close_date: dayOfMonthThatComes(),
      owner_user_id: ownerId,
    }),
  );
  dealsSemeados.push(
    await insertQaRecord("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: pipelineId,
      stage_id: stageGains,
      title: `Ganho no celular ${BRAND}`,
      value_cents: 50_000,
      currency: "BRL",
      owner_user_id: ownerId,
    }),
  );

  const channel = await insertQaRecord("channel_sessions", {
    organization_id: c.org_id,
    waha_session_name: `celular-cabe-${BRAND}`,
    display_name: `Canal celular ${BRAND}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  channelsSemeados.push(channel);
  const contact = await insertQaRecord("contacts", {
    organization_id: c.org_id,
    name: `Contato celular ${BRAND}`,
    phone_number: `+55119${BRAND}0`,
  });
  contactsSemeados.push(contact);
  conversationsSemeadas.push(
    await insertQaRecord("conversations", {
      organization_id: c.org_id,
      contact_id: contact,
      channel_session_id: channel,
      status: "open",
      assigned_to_user_id: ownerId,
      assigned_at: new Date().toISOString(),
      last_message_at: new Date().toISOString(),
    }),
  );
});

test.afterAll(async () => {
  const failures: string[] = [];
  const clear = async (table: string, ids: string[]) => {
    if (!ids.length) return;
    const { error } = await admin.from(table).delete().in("id", ids);
    if (error) failures.push(`${table} (${ids.join(", ")}): ${error.message}`);
  };
  await clear("crm_leads", dealsSemeados);
  await clear("crm_stages", stagesSemeadas);
  await clear("conversations", conversationsSemeadas);
  await clear("contacts", contactsSemeados);
  await clear("channel_sessions", channelsSemeados);
  if (failures.length) throw new Error(`a limpeza da semente deixou sobra:\n${failures.join("\n")}`);
});

async function measureEstouro(page: Page): Promise<{ body: number; main: number; janela: number }> {
  return page.evaluate(() => {
    const mainLocal = document.querySelector<HTMLElement>("main");
    return {
      body: document.body.scrollWidth - document.documentElement.clientWidth,
      main: mainLocal ? mainLocal.scrollWidth - mainLocal.clientWidth : 0,
      janela: document.documentElement.clientWidth,
    };
  });
}

async function estabilizar(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const windowLocal = window as unknown as { __larguraAnterior?: string; __quietos?: number };
      const now = `${document.body.scrollWidth}:${document.querySelector("main")?.scrollWidth ?? 0}`;
      if (windowLocal.__larguraAnterior === now) {
        windowLocal.__quietos = (windowLocal.__quietos ?? 0) + 1;
      } else {
        windowLocal.__quietos = 0;
        windowLocal.__larguraAnterior = now;
      }
      return (windowLocal.__quietos ?? 0) >= 3;
    },
    undefined,
    { timeout: 15_000, polling: 120 },
  );
}

async function open(page: Page, route: string): Promise<void> {
  await page.goto(route);
  await page.waitForLoadState("networkidle").catch(() => {});
  await estabilizar(page);
}

async function measureDiscountOfFooter(page: Page) {
  return page.evaluate(() => {
    const mainLocal = document.querySelector<HTMLElement>("main");
    const bar = document.querySelector<HTMLElement>("nav[data-barra-inferior]");
    return {
      variavel: document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
      atributo: mainLocal?.dataset.rodapeOcupado ?? null,
      descontado: mainLocal ? Math.round(parseFloat(getComputedStyle(mainLocal).paddingBottom)) : -1,
      alturaDaBarra: bar ? Math.round(bar.getBoundingClientRect().height) : -1,
    };
  });
}

async function waitFooterAcomodar(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete (window as unknown as { __rodape?: string }).__rodape;
  });
  await page.waitForFunction(
    () => {
      const windowLocal = window as unknown as { __rodape?: string; __quieto?: number; __desde?: number };
      const mainLocal = document.querySelector<HTMLElement>("main");
      const now = [
        document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
        mainLocal?.dataset.rodapeOcupado ?? "",
        mainLocal ? getComputedStyle(mainLocal).paddingBottom : "",
      ].join("|");
      if (windowLocal.__rodape !== now) {
        windowLocal.__rodape = now;
        windowLocal.__quieto = 0;
        windowLocal.__desde = Date.now();
      } else {
        windowLocal.__quieto = (windowLocal.__quieto ?? 0) + 1;
      }
      return (windowLocal.__quieto ?? 0) >= 3 && Date.now() - (windowLocal.__desde ?? Date.now()) >= 600;
    },
    undefined,
    { timeout: 15_000, polling: 120 },
  );
}

const creds = readCredentials();

async function tablesThatRolamInOwnBox(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLTableElement>("main table"))
      .map((table) => ({ tabela: table, caixa: table.parentElement }))
      .filter(({ caixa: box }) => box?.classList.contains("overflow-auto"))
      .filter(({ caixa: box }) => box!.scrollWidth - box!.clientWidth > 1)
      .map(({ tabela: table }) => (table.querySelector("thead")?.textContent ?? "").trim().slice(0, 60)),
  );
}

async function checkCardsOfPanel(page: Page): Promise<void> {
  const ranking = page.locator("main table", { has: page.locator("th", { hasText: /mediana/ }) });
  await expect(ranking, "o ranking semeado não apareceu no painel").toHaveCount(1);
  expect(
    await ranking.locator("thead").evaluate((el) => getComputedStyle(el).display),
    "o cabeçalho do ranking continua à vista a 390px: a linha não virou cartão",
  ).toBe("none");

  const channels = page.locator("main table", {
    has: page.locator("th", { hasText: /Sem resposta|Sin respuesta/ }),
  });
  await expect(channels, "o Por canal semeado não apareceu no painel").toHaveCount(1);
  expect(
    await channels.locator("thead").evaluate((el) => getComputedStyle(el).display),
    "o cabeçalho de Por canal continua à vista a 390px",
  ).toBe("none");
}

test("surfaces do not overflow the screen in 360 or 390px", async ({ page }) => {
  await loginAsAdmin(page, creds);

  const estouros: string[] = [];
  for (const width of LARGURAS) {
    await page.setViewportSize({ width: width, height: 844 });
    for (const { rota: route, nome: name } of SURFACES) {
      await open(page, route);
      const { body, main, janela: windowLocal } = await measureEstouro(page);
      await page.screenshot({ path: path.join(EVIDENCE, `${width}-${name}.png`) });
      const estouro = Math.max(body, main);
      if (estouro > 1) {
        estouros.push(`${route} em ${width}px: passa ${estouro}px de ${windowLocal} (body ${body}, main ${main})`);
      }
      if (name === "painel" || name === "relatorios") {
        for (const table of await tablesThatRolamInOwnBox(page)) {
          estouros.push(`${route} em ${width}px: a tabela "${table}" rola para o lado dentro da própria caixa`);
        }
      }
      if (name === "painel" && width === 390) await checkCardsOfPanel(page);
    }
  }

  expect(
    estouros,
    "o excedente NÃO ganha barra de rolagem neste produto (overflow-x: clip): ele some pela direita",
  ).toEqual([]);
});

test("No panel controls are below 44px in height at 360px", async ({ page }) => {
  await loginAsAdmin(page, creds);
  await page.setViewportSize({ width: 360, height: 844 });
  await open(page, "/app/metrics");

  const rule = page.locator('main input[inputmode="numeric"]');
  await expect(rule, "o campo da régua de abandono não está no painel").toHaveCount(1);
  const buttons = page.locator("main button");
  const before = await buttons.count();
  const hours = Number(await rule.inputValue());
  await rule.fill(String(hours >= 2160 ? hours - 1 : hours + 1));
  await expect.poll(() => buttons.count(), { message: "o Salvar da régua não apareceu" }).toBe(before + 1);

  const short = await page.evaluate((floor) => {
    const out: Array<{ marca: string; texto: string; w: number; h: number }> = [];
    for (const el of document.querySelectorAll<HTMLElement>(
      'a[href], button, [role="button"], input, select, textarea',
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (el.tagName === "A" && style.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      if (r.height >= floor) continue;
      out.push({
        marca: el.tagName.toLowerCase(),
        texto: (el.textContent ?? "").trim().slice(0, 30),
        w: Math.round(r.width),
        h: Math.round(r.height),
      });
    }
    return out;
  }, FLOOR_OF_TAP);

  expect(
    short,
    `controles com menos de ${FLOOR_OF_TAP}px de ALTURA em 360px — ` +
      `princípio 4 de docs/design-system/screen-flow/07-responsive-strategy.md`,
  ).toEqual([]);
});

test("the tab bar takes up the footer on mobile and NOTHING on the desktop", async ({ page }) => {
  await loginAsAdmin(page, creds);

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/app/kanban");

  await expect(page.locator("nav[data-barra-inferior]")).toBeVisible();
  const inPhone = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>("nav[data-barra-inferior]");
    const mainLocal = document.querySelector<HTMLElement>("main");
    if (!nav || !mainLocal) return null;
    const r = nav.getBoundingClientRect();
    return {
      altura: Math.round(r.height),
      folgaAteOFundo: Math.round(window.innerHeight - r.bottom),
      descontado: Math.round(parseFloat(getComputedStyle(mainLocal).paddingBottom)),
    };
  });

  expect(inPhone).not.toBeNull();
  expect(inPhone!.folgaAteOFundo).toBe(0);
  expect(inPhone!.altura).toBeGreaterThanOrEqual(FLOOR_OF_TAP);
  expect(inPhone!.descontado).toBeGreaterThanOrEqual(inPhone!.altura);

  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/app/kanban");

  await expect(page.locator("nav[data-barra-inferior]")).toBeHidden();
  const reserve = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
  );
  expect(reserve === "" || reserve === "0px").toBe(true);
});

test("when you widen the window WITHOUT reloading, the bar that comes out of sight returns the skirting board to the floor", async ({
  page,
}) => {
  await loginAsAdmin(page, creds);

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/app/kanban");
  await expect(page.locator("nav[data-barra-inferior]")).toBeVisible();
  await waitFooterAcomodar(page);

  const estreito = await measureDiscountOfFooter(page);
  expect(estreito.alturaDaBarra, "a barra de abas não está à vista em 390px").toBeGreaterThanOrEqual(
    FLOOR_OF_TAP,
  );
  expect(estreito.variavel).toBe(`${estreito.alturaDaBarra}px`);
  expect(estreito.descontado).toBeGreaterThanOrEqual(estreito.alturaDaBarra);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator("nav[data-barra-inferior]")).toBeHidden();
  await waitFooterAcomodar(page);

  const largo = await measureDiscountOfFooter(page);
  // eslint-disable-next-line no-console
  console.log(`[rodape-3061] estreito=${JSON.stringify(estreito)} largo=${JSON.stringify(largo)}`);
  expect(largo.alturaDaBarra).toBe(0);
  expect(
    largo.variavel === "" || largo.variavel === "0px",
    `--rodape-ocupado ficou preso em ${largo.variavel || "(vazio)"} depois de a barra sair de vista`,
  ).toBe(true);
  expect(largo.atributo, "o <main> continua descontando a barra que sumiu").toBe("0");
  expect(largo.descontado).toBe(24);
});
