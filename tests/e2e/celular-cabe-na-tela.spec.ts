import { mkdirSync } from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { admin, creds as credsDaOrganizacao, insere } from "./qa-l12-comum";

const EVIDENCE = path.join(process.cwd(), "evidence", "celular-quase-nativo-20261005");
mkdirSync(EVIDENCE, { recursive: true });

test.describe.configure({ timeout: 180_000 });

/** O piso de alvo de toque da Apple HIG, adotado pelo princípio 4 da estratégia. */
const PISO_DE_TOQUE = 44;

const LARGURAS = [360, 390] as const;

const SUPERFICIES = [
  { rota: "/app/inbox", nome: "inbox" },
  { rota: "/app/kanban", nome: "funis" },
  { rota: "/app/agenda", nome: "agenda" },
  { rota: "/app/metrics", nome: "painel" },
  { rota: "/app/activities", nome: "relatorios" },
] as const;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** Só letras e dígitos: entra no `slug` da etapa, que aceita `[a-z0-9_-]`. */
const MARCA = `${Date.now()}`.slice(-7);
const negociosSemeados: string[] = [];
const etapasSemeadas: string[] = [];
const conversasSemeadas: string[] = [];
const contatosSemeados: string[] = [];
const canaisSemeados: string[] = [];

/** O dia 15 do mês que vem, em `YYYY-MM-DD` — cai na Previsão como um mês. */
function diaDoMesQueVem(): string {
  const hoje = new Date();
  return new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + 1, 15))
    .toISOString()
    .slice(0, 10);
}

test.beforeAll(async () => {
  const c = credsDaOrganizacao();
  const donoId = c.users.admin!.id;

  // O funil que a Previsão lê: o mesmo critério de `/api/v1/pipelines/default`.
  const { data: funil, error: erroDoFunil } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", c.org_id)
    .eq("is_archived", false)
    .order("is_default", { ascending: false })
    .order("position", { ascending: true })
    .limit(1)
    .single();
  if (erroDoFunil || !funil) throw new Error(`funil padrão: ${erroDoFunil?.message ?? "nenhum"}`);
  const funilId = (funil as { id: string }).id;

  const etapaComChance = await insere("crm_stages", {
    organization_id: c.org_id,
    pipeline_id: funilId,
    name: `Previsao ${MARCA}`,
    slug: `previsao-${MARCA}`,
    position: 999_999,
    win_probability: 50,
  });
  etapasSemeadas.push(etapaComChance);

  // O ganho: um funil só tem UMA etapa de ganho ativa (`uniq_crm_stages_pipeline_won`);
  // usa a que existe e só cria quando não há.
  const { data: ganha } = await admin
    .from("crm_stages")
    .select("id")
    .eq("pipeline_id", funilId)
    .eq("is_won", true)
    .eq("is_archived", false)
    .maybeSingle();
  let etapaGanha = (ganha as { id: string } | null)?.id;
  if (!etapaGanha) {
    etapaGanha = await insere("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: funilId,
      name: `Ganho ${MARCA}`,
      slug: `ganho-${MARCA}`,
      position: 1_000_000,
      is_won: true,
    });
    etapasSemeadas.push(etapaGanha);
  }

  negociosSemeados.push(
    await insere("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: funilId,
      stage_id: etapaComChance,
      title: `Previsao no celular ${MARCA}`,
      value_cents: 123_456_789,
      currency: "BRL",
      expected_close_date: diaDoMesQueVem(),
      owner_user_id: donoId,
    }),
  );
  // `trg_crm_lead_close_on_stage` fecha como ganho (status e `closed_at`) ao
  // nascer na etapa de ganho: é o que `fn_attendant_metrics` conta.
  negociosSemeados.push(
    await insere("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: funilId,
      stage_id: etapaGanha,
      title: `Ganho no celular ${MARCA}`,
      value_cents: 50_000,
      currency: "BRL",
      owner_user_id: donoId,
    }),
  );

  const canal = await insere("channel_sessions", {
    organization_id: c.org_id,
    waha_session_name: `celular-cabe-${MARCA}`,
    display_name: `Canal celular ${MARCA}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  canaisSemeados.push(canal);
  const contato = await insere("contacts", {
    organization_id: c.org_id,
    name: `Contato celular ${MARCA}`,
    phone_number: `+55119${MARCA}0`,
  });
  contatosSemeados.push(contato);
  conversasSemeadas.push(
    await insere("conversations", {
      organization_id: c.org_id,
      contact_id: contato,
      channel_session_id: canal,
      status: "open",
      assigned_to_user_id: donoId,
      assigned_at: new Date().toISOString(),
      last_message_at: new Date().toISOString(),
    }),
  );
});

test.afterAll(async () => {
  const falhas: string[] = [];
  const apagar = async (tabela: string, ids: string[]) => {
    if (!ids.length) return;
    const { error } = await admin.from(tabela).delete().in("id", ids);
    if (error) falhas.push(`${tabela} (${ids.join(", ")}): ${error.message}`);
  };
  await apagar("crm_leads", negociosSemeados);
  await apagar("crm_stages", etapasSemeadas);
  await apagar("conversations", conversasSemeadas);
  await apagar("contacts", contatosSemeados);
  await apagar("channel_sessions", canaisSemeados);
  if (falhas.length) throw new Error(`a limpeza da semente deixou sobra:\n${falhas.join("\n")}`);
});

/** Quanto o conteúdo passa da janela: o `body` OU o `<main>` (ver o cabeçalho). */
async function medirEstouro(page: Page): Promise<{ body: number; main: number; janela: number }> {
  return page.evaluate(() => {
    const principal = document.querySelector<HTMLElement>("main");
    return {
      // ⚠️ `body.scrollWidth`, NUNCA `documentElement.scrollWidth` — ver o
      // cabeçalho deste arquivo. A escolha errada aqui faz o gate medir zero.
      body: document.body.scrollWidth - document.documentElement.clientWidth,
      main: principal ? principal.scrollWidth - principal.clientWidth : 0,
      janela: document.documentElement.clientWidth,
    };
  });
}

/** Espera a largura do `body` e a do `<main>` pararem de mudar — fim das transições. */
async function estabilizar(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const janela = window as unknown as { __larguraAnterior?: string; __quietos?: number };
      const agora = `${document.body.scrollWidth}:${document.querySelector("main")?.scrollWidth ?? 0}`;
      if (janela.__larguraAnterior === agora) {
        janela.__quietos = (janela.__quietos ?? 0) + 1;
      } else {
        janela.__quietos = 0;
        janela.__larguraAnterior = agora;
      }
      return (janela.__quietos ?? 0) >= 3;
    },
    undefined,
    { timeout: 15_000, polling: 120 },
  );
}

async function abrir(page: Page, rota: string): Promise<void> {
  await page.goto(rota);
  await page.waitForLoadState("networkidle").catch(() => {});
  await estabilizar(page);
}

async function medirODescontoDoRodape(page: Page) {
  return page.evaluate(() => {
    const principal = document.querySelector<HTMLElement>("main");
    const barra = document.querySelector<HTMLElement>("nav[data-barra-inferior]");
    return {
      variavel: document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
      atributo: principal?.dataset.rodapeOcupado ?? null,
      descontado: principal ? Math.round(parseFloat(getComputedStyle(principal).paddingBottom)) : -1,
      alturaDaBarra: barra ? Math.round(barra.getBoundingClientRect().height) : -1,
    };
  });
}

async function esperarORodapeAcomodar(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete (window as unknown as { __rodape?: string }).__rodape;
  });
  await page.waitForFunction(
    () => {
      const janela = window as unknown as { __rodape?: string; __quieto?: number; __desde?: number };
      const principal = document.querySelector<HTMLElement>("main");
      const agora = [
        document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
        principal?.dataset.rodapeOcupado ?? "",
        principal ? getComputedStyle(principal).paddingBottom : "",
      ].join("|");
      if (janela.__rodape !== agora) {
        janela.__rodape = agora;
        janela.__quieto = 0;
        janela.__desde = Date.now();
      } else {
        janela.__quieto = (janela.__quieto ?? 0) + 1;
      }
      return (janela.__quieto ?? 0) >= 3 && Date.now() - (janela.__desde ?? Date.now()) >= 600;
    },
    undefined,
    { timeout: 15_000, polling: 120 },
  );
}

const creds = lerCreds();

async function tabelasQueRolamNaPropriaCaixa(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLTableElement>("main table"))
      .map((tabela) => ({ tabela, caixa: tabela.parentElement }))
      .filter(({ caixa }) => caixa?.classList.contains("overflow-auto"))
      .filter(({ caixa }) => caixa!.scrollWidth - caixa!.clientWidth > 1)
      .map(({ tabela }) => (tabela.querySelector("thead")?.textContent ?? "").trim().slice(0, 60)),
  );
}

async function conferirOsCartoesDoPainel(page: Page): Promise<void> {
  const ranking = page.locator("main table", { has: page.locator("th", { hasText: /mediana/ }) });
  await expect(ranking, "o ranking semeado não apareceu no painel").toHaveCount(1);
  expect(
    await ranking.locator("thead").evaluate((el) => getComputedStyle(el).display),
    "o cabeçalho do ranking continua à vista a 390px: a linha não virou cartão",
  ).toBe("none");

  const canais = page.locator("main table", {
    has: page.locator("th", { hasText: /Sem resposta|Sin respuesta/ }),
  });
  await expect(canais, "o Por canal semeado não apareceu no painel").toHaveCount(1);
  expect(
    await canais.locator("thead").evaluate((el) => getComputedStyle(el).display),
    "o cabeçalho de Por canal continua à vista a 390px",
  ).toBe("none");
}

test("as superfícies não estouram a tela em 360 nem em 390px", async ({ page }) => {
  await loginComoAdmin(page, creds);

  const estouros: string[] = [];
  for (const largura of LARGURAS) {
    await page.setViewportSize({ width: largura, height: 844 });
    for (const { rota, nome } of SUPERFICIES) {
      await abrir(page, rota);
      const { body, main, janela } = await medirEstouro(page);
      await page.screenshot({ path: path.join(EVIDENCE, `${largura}-${nome}.png`) });
      const estouro = Math.max(body, main);
      if (estouro > 1) {
        estouros.push(`${rota} em ${largura}px: passa ${estouro}px de ${janela} (body ${body}, main ${main})`);
      }
      if (nome === "painel" || nome === "relatorios") {
        for (const tabela of await tabelasQueRolamNaPropriaCaixa(page)) {
          estouros.push(`${rota} em ${largura}px: a tabela "${tabela}" rola para o lado dentro da própria caixa`);
        }
      }
      if (nome === "painel" && largura === 390) await conferirOsCartoesDoPainel(page);
    }
  }

  expect(
    estouros,
    "o excedente NÃO ganha barra de rolagem neste produto (overflow-x: clip): ele some pela direita",
  ).toEqual([]);
});

test("nenhum controle do painel fica abaixo de 44px de altura em 360px", async ({ page }) => {
  await loginComoAdmin(page, creds);
  await page.setViewportSize({ width: 360, height: 844 });
  await abrir(page, "/app/metrics");

  const regua = page.locator('main input[inputmode="numeric"]');
  await expect(regua, "o campo da régua de abandono não está no painel").toHaveCount(1);
  const botoes = page.locator("main button");
  const antes = await botoes.count();
  const horas = Number(await regua.inputValue());
  await regua.fill(String(horas >= 2160 ? horas - 1 : horas + 1));
  await expect.poll(() => botoes.count(), { message: "o Salvar da régua não apareceu" }).toBe(antes + 1);

  const curtos = await page.evaluate((piso) => {
    const fora: Array<{ marca: string; texto: string; w: number; h: number }> = [];
    for (const el of document.querySelectorAll<HTMLElement>(
      'a[href], button, [role="button"], input, select, textarea',
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const estilo = getComputedStyle(el);
      if (estilo.visibility === "hidden" || estilo.display === "none") continue;
      if (el.tagName === "A" && estilo.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      if (r.height >= piso) continue;
      fora.push({
        marca: el.tagName.toLowerCase(),
        texto: (el.textContent ?? "").trim().slice(0, 30),
        w: Math.round(r.width),
        h: Math.round(r.height),
      });
    }
    return fora;
  }, PISO_DE_TOQUE);

  expect(
    curtos,
    `controles com menos de ${PISO_DE_TOQUE}px de ALTURA em 360px — ` +
      `princípio 4 de docs/design-system/screen-flow/07-responsive-strategy.md`,
  ).toEqual([]);
});

test("a barra de abas ocupa rodapé no celular e NADA no desktop", async ({ page }) => {
  await loginComoAdmin(page, creds);

  // ── no celular: existe, encosta no fundo, e o conteúdo desconta ────────────
  await page.setViewportSize({ width: 390, height: 844 });
  await abrir(page, "/app/kanban");

  await expect(page.locator("nav[data-barra-inferior]")).toBeVisible();
  const noCelular = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>("nav[data-barra-inferior]");
    const principal = document.querySelector<HTMLElement>("main");
    if (!nav || !principal) return null;
    const r = nav.getBoundingClientRect();
    return {
      altura: Math.round(r.height),
      folgaAteOFundo: Math.round(window.innerHeight - r.bottom),
      descontado: Math.round(parseFloat(getComputedStyle(principal).paddingBottom)),
    };
  });

  expect(noCelular).not.toBeNull();
  // Encosta no fundo: é barra de abas, não painel flutuante.
  expect(noCelular!.folgaAteOFundo).toBe(0);
  expect(noCelular!.altura).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
  expect(noCelular!.descontado).toBeGreaterThanOrEqual(noCelular!.altura);

  await page.setViewportSize({ width: 1440, height: 900 });
  await abrir(page, "/app/kanban");

  await expect(page.locator("nav[data-barra-inferior]")).toBeHidden();
  const reserva = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue("--rodape-ocupado").trim(),
  );
  expect(reserva === "" || reserva === "0px").toBe(true);
});

test("ao alargar a janela SEM recarregar, a barra que sai de vista devolve o rodapé ao piso", async ({
  page,
}) => {
  await loginComoAdmin(page, creds);

  // ── ESTREITO: a barra está à vista e a reserva é o que ela mede ────────────
  await page.setViewportSize({ width: 390, height: 844 });
  await abrir(page, "/app/kanban");
  await expect(page.locator("nav[data-barra-inferior]")).toBeVisible();
  await esperarORodapeAcomodar(page);

  const estreito = await medirODescontoDoRodape(page);
  expect(estreito.alturaDaBarra, "a barra de abas não está à vista em 390px").toBeGreaterThanOrEqual(
    PISO_DE_TOQUE,
  );
  // CONTROLE (o mesmo do caso de cima): estreito, a reserva continua valendo o
  // que a barra mede, e o `<main>` desconta pelo menos isso.
  expect(estreito.variavel).toBe(`${estreito.alturaDaBarra}px`);
  expect(estreito.descontado).toBeGreaterThanOrEqual(estreito.alturaDaBarra);

  // ── ALARGA A MESMA PÁGINA — sem `abrir`, sem `goto`, sem `reload` ──────────
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator("nav[data-barra-inferior]")).toBeHidden();
  await esperarORodapeAcomodar(page);

  const largo = await medirODescontoDoRodape(page);
  // eslint-disable-next-line no-console
  console.log(`[rodape-3061] estreito=${JSON.stringify(estreito)} largo=${JSON.stringify(largo)}`);
  // A barra saiu de vista: a medida dela é zero e o hook tem de gravar esse zero.
  expect(largo.alturaDaBarra).toBe(0);
  expect(
    largo.variavel === "" || largo.variavel === "0px",
    `--rodape-ocupado ficou preso em ${largo.variavel || "(vazio)"} depois de a barra sair de vista`,
  ).toBe(true);
  expect(largo.atributo, "o <main> continua descontando a barra que sumiu").toBe("0");
  // E o que a pessoa vê: o piso do `p-6` da casca, não os 54px da barra.
  expect(largo.descontado).toBe(24);
});
