import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import * as path from "node:path";

import { test, type Locator, type Page } from "./helpers/test";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

import { admin, creds, expect, insere, type Creds } from "./qa-l12-comum";

/** O piso de alvo de toque, o mesmo de `celular-cabe-na-tela.spec.ts`. */
const PISO_DE_TOQUE = 44;
/** O `<main>` tem `p-4` abaixo de `sm`: o conteúdo mora entre 16 e 374px. */
const BORDA_DIREITA = 375;

const MARCA = `${Date.now()}`.slice(-7);
const CONTATO = `Cliente Comercial ${MARCA}`;
const TITULO = `Proposta de reforma completa da cozinha e da área de serviço ${MARCA}`;
const LANCAMENTO = `Aluguel da sala ${MARCA}`;
const CHAVE_MODULO = "MODULO_PROPOSTAS";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: "pt-BR" });

async function medir(alvo: Locator) {
  return alvo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, width: r.width, height: r.height };
  });
}

async function semRolagemNoMain(page: Page, tela: string) {
  const rolagem = await page.locator("main").evaluate((m) => m.scrollWidth - m.clientWidth);
  expect(rolagem, `${tela}: o conteúdo rola para o lado dentro do <main>`).toBeLessThanOrEqual(1);
}

async function dentroDaTela(alvo: Locator, rotulo: string) {
  const r = await medir(alvo);
  expect(r.left, `${rotulo} passa da borda esquerda`).toBeGreaterThanOrEqual(15);
  expect(r.right, `${rotulo} passa da borda direita`).toBeLessThanOrEqual(BORDA_DIREITA);
}

test.describe("vendas e dinheiro no celular", () => {
  test.describe.configure({ timeout: 300_000 });

  let c: Creds;
  let moduloAntes: string | null = null;
  let propostasAntes: unknown;
  const ids = { contato: "", negocio: "", proposta: "", demanda: "", conta: "", lancamento: "" };

  test.beforeAll(async () => {
    c = creds();

    // O radar de `scripts/seed-e2e-radar.ts`: um negócio frio com conversa sem
    // dono, que é o que faz o botão "Assumir" aparecer. Idempotente.
    execFileSync("npx", ["tsx", "scripts/seed-e2e-radar.ts"], { stdio: "inherit" });

    // Propostas é módulo da instalação E capacidade da organização: as duas
    // chaves ligadas, guardando o estado de antes para devolver.
    const modulo = await admin.from("platform_config").select("valor").eq("chave", CHAVE_MODULO).maybeSingle();
    if (modulo.error) throw modulo.error;
    moduloAntes = (modulo.data?.valor as string | null) ?? null;
    const ligar = await admin
      .from("platform_config")
      .upsert({ chave: CHAVE_MODULO, valor: "ligado", eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" });
    if (ligar.error) throw ligar.error;

    const org = await admin.from("organizations").select("settings").eq("id", c.org_id).single();
    if (org.error) throw org.error;
    const settings = (org.data.settings ?? {}) as Record<string, unknown>;
    propostasAntes = settings.proposals;
    const anterior = (settings.proposals ?? {}) as Record<string, unknown>;
    const capacidade = await admin
      .from("organizations")
      .update({ settings: { ...settings, proposals: { ...anterior, enabled: true } } })
      .eq("id", c.org_id);
    if (capacidade.error) throw capacidade.error;

    const funil = await admin
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", c.org_id)
      .eq("is_default", true)
      .single();
    if (funil.error) throw funil.error;
    const etapa = await admin
      .from("crm_stages")
      .select("id")
      .eq("pipeline_id", funil.data.id)
      .eq("is_archived", false)
      .order("position")
      .limit(1)
      .single();
    if (etapa.error) throw etapa.error;

    ids.contato = await insere("contacts", { organization_id: c.org_id, name: CONTATO, tags: [] });
    ids.negocio = await insere("crm_leads", {
      organization_id: c.org_id,
      pipeline_id: funil.data.id,
      stage_id: etapa.data.id,
      contact_id: ids.contato,
      title: `Negócio ${MARCA}`,
      position_in_stage: 9000,
      source: "manual",
    });
    ids.proposta = await insere("crm_proposals", {
      organization_id: c.org_id,
      lead_id: ids.negocio,
      contact_id: ids.contato,
      status: "enviada",
      titulo: TITULO,
      total_cents: 1_250_000,
      numero: 9000 + (Number(MARCA) % 999),
      ano: 2026,
      sent_at: new Date().toISOString(),
    });
    // Aberta há 30 dias: vai para o topo da lista "sem próximo passo".
    ids.demanda = await insere("demandas", {
      organization_id: c.org_id,
      contact_id: ids.contato,
      lead_id: ids.negocio,
      origem: "manual",
      aberta_em: new Date(Date.now() - 30 * 24 * 3_600_000).toISOString(),
    });
    ids.conta = await insere("financial_accounts", { organization_id: c.org_id, name: `Caixa ${MARCA}` });
    // Sem `entry_date`: o padrão é o dia de hoje, dentro do período que a tela abre.
    ids.lancamento = await insere("financial_entries", {
      organization_id: c.org_id,
      account_id: ids.conta,
      direction: "out",
      amount_cents: 120_000,
      description: LANCAMENTO,
      status: "pending",
      origin: "manual",
    });
  });

  test.afterAll(async () => {
    // Cada passo roda mesmo que o anterior falhe, e o que falhou é cobrado no
    // fim: limpeza que engole erro deixa dado de teste para trás calada.
    const erros: string[] = [];
    const confere = (passo: string, res: { error: { message: string } | null }) => {
      if (res.error) erros.push(`${passo}: ${res.error.message}`);
    };

    // Filhos antes de pais: o lançamento prende a conta (`on delete restrict`),
    // e demanda e proposta apontam para o negócio, que aponta para o contato.
    if (ids.lancamento) confere("apagar lançamento", await admin.from("financial_entries").delete().eq("id", ids.lancamento));
    if (ids.conta) confere("apagar conta", await admin.from("financial_accounts").delete().eq("id", ids.conta));
    if (ids.demanda) confere("apagar demanda", await admin.from("demandas").delete().eq("id", ids.demanda));
    if (ids.proposta) confere("apagar proposta", await admin.from("crm_proposals").delete().eq("id", ids.proposta));
    if (ids.negocio) confere("apagar negócio", await admin.from("crm_leads").delete().eq("id", ids.negocio));
    if (ids.contato) confere("apagar contato", await admin.from("contacts").delete().eq("id", ids.contato));

    const org = await admin.from("organizations").select("settings").eq("id", c.org_id).single();
    confere("ler organizations.settings para devolver", org);
    if (!org.error) {
      const { proposals: _ligada, ...resto } = (org.data.settings ?? {}) as Record<string, unknown>;
      const devolvida = propostasAntes === undefined ? resto : { ...resto, proposals: propostasAntes };
      confere("devolver organizations.settings", await admin.from("organizations").update({ settings: devolvida }).eq("id", c.org_id));
    }
    if (moduloAntes === null) {
      confere("devolver platform_config", await admin.from("platform_config").delete().eq("chave", CHAVE_MODULO));
    } else {
      confere(
        "devolver platform_config",
        await admin
          .from("platform_config")
          .upsert({ chave: CHAVE_MODULO, valor: moduloAntes, eh_segredo: false, semeado_do_env: false }, { onConflict: "chave" }),
      );
    }

    if (erros.length > 0) throw new Error(`a limpeza da spec deixou dado para trás:\n${erros.join("\n")}`);
  });

  test("[P1] o gestor alcança cada ação de vendas e dinheiro no celular", async ({ page }, info) => {
    await loginComoAdmin(page, lerCreds());
    // Sem toque emulado as classes de ponteiro grosso não valeriam.
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const foto = async (nome: string) =>
      info.attach(nome, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    // 1. Conexões.
    await page.goto("/app/connections");
    const conectar = page.getByRole("button", { name: "Connect new WhatsApp" });
    await expect(conectar).toBeVisible({ timeout: 30_000 });
    await semRolagemNoMain(page, "Connections");
    await dentroDaTela(conectar, "Connect new WhatsApp");
    await dentroDaTela(page.getByRole("button", { name: "Schedule pause" }), "Schedule pause");
    const responsaveis = page.getByRole("link", { name: "Configure owners by number" });
    expect((await medir(responsaveis)).height, "link de responsáveis").toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    await foto("01-conexoes");

    // 2. Webhooks: as quatro abas na tela, nenhuma rolando escondida.
    await page.goto("/app/webhooks");
    const fila = page.getByRole("tablist").first();
    await expect(fila.getByRole("tab")).toHaveCount(4, { timeout: 30_000 });
    expect(await fila.evaluate((el) => el.scrollWidth - el.clientWidth), "a fila de abas rola por dentro").toBeLessThanOrEqual(1);
    for (const aba of await fila.getByRole("tab").all()) {
      const nome = (await aba.textContent()) ?? "aba";
      await dentroDaTela(aba, nome);
      const toque = await aba.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const ehAba = (alvo: Element | null) => alvo !== null && (alvo === el || el.contains(alvo));
        return { borda: ehAba(document.elementFromPoint(x, r.top + 3)), acima: ehAba(document.elementFromPoint(x, r.top - 1)) };
      });
      expect(toque.acima, `${nome}: controle — 1px acima da aba ainda acerta a aba`).toBe(false);
      expect(toque.borda, `${nome}: a borda de cima não recebe o toque`).toBe(true);
    }
    await expect(page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ })).toBeVisible({ timeout: 30_000 });
    await semRolagemNoMain(page, "Webhooks");
    await foto("02-webhooks");

    // 3. Radar.
    await page.goto("/app/radar");
    const radar = JSON.parse(readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8")) as {
      radar: { at_risk_title: string };
    };
    const item = page.getByTestId("radar-item").filter({ hasText: radar.radar.at_risk_title });
    await expect(item).toBeVisible({ timeout: 30_000 });
    await dentroDaTela(item.getByTestId("radar-claim"), "Take over");
    const titulo = item.getByText(radar.radar.at_risk_title, { exact: true });
    expect((await medir(titulo)).width, "o título do item espremido pelos botões").toBeGreaterThanOrEqual(150);
    const semPasso = page.getByTestId("radar-sem-passo-link").first();
    await expect(semPasso).toBeVisible();
    expect((await medir(semPasso)).height, "link da lista sem próximo passo").toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    await semRolagemNoMain(page, "Radar");
    await foto("03-radar");

    // 4. Lista de propostas em cartão.
    await page.goto("/app/proposals");
    const linkDaProposta = page.getByRole("link", { name: TITULO });
    await expect(linkDaProposta).toBeVisible({ timeout: 30_000 });
    expect(await page.locator("thead").evaluate((el) => getComputedStyle(el).display)).toBe("none");
    const caixa = await page
      .locator("table")
      .evaluate((tabela) => tabela.parentElement!.scrollWidth - tabela.parentElement!.clientWidth);
    expect(caixa, "a caixa da tabela de propostas rola para o lado").toBeLessThanOrEqual(1);
    const primeiraCaixa = await linkDaProposta.evaluate((el) => el.getClientRects()[0]?.height ?? 0);
    expect(primeiraCaixa, "a caixa do link do título da proposta").toBeGreaterThanOrEqual(PISO_DE_TOQUE);
    expect((await medir(linkDaProposta)).right).toBeLessThanOrEqual(BORDA_DIREITA);
    await semRolagemNoMain(page, "Proposals");
    await foto("04-propostas");

    // 5. Detalhe da proposta enviada.
    await page.goto(`/app/proposals/${ids.proposta}`);
    const aceitar = page.getByRole("button", { name: "Mark as accepted" });
    await expect(aceitar).toBeVisible({ timeout: 30_000 });
    for (const rotulo of ["Mark as accepted", "Mark as declined", "Review this proposal"]) {
      await dentroDaTela(page.getByRole("button", { name: rotulo }), rotulo);
    }
    await semRolagemNoMain(page, "Detalhe da proposta");
    await foto("05-proposta-enviada");

    // 6. Meta Ads, sem conta conectada.
    await page.goto("/app/ads/meta");
    await expect(page.getByRole("heading", { name: "Meta Ads" })).toBeVisible({ timeout: 30_000 });
    await semRolagemNoMain(page, "Meta Ads");
    await foto("06-meta-ads");

    // 7. Faturamento: Pagar e × lado a lado, cada um com 44px, sem se cobrir.
    await page.goto("/app/faturamento");
    const pagar = page.getByTestId(`pagar-${ids.lancamento}`);
    await expect(pagar).toBeVisible({ timeout: 30_000 });
    const linha = page.locator("tr").filter({ has: pagar });
    expect(await linha.evaluate((el) => getComputedStyle(el).display)).toBe("flex");
    const remover = linha.getByRole("button", { name: "Remove entry" });
    const p = await medir(pagar);
    const x = await medir(remover);
    for (const [rotulo, caixaDoBotao] of [["Pay", p], ["×", x]] as const) {
      expect(caixaDoBotao.height, `${rotulo}: altura`).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
      expect(caixaDoBotao.width, `${rotulo}: largura`).toBeGreaterThanOrEqual(PISO_DE_TOQUE);
      expect(caixaDoBotao.right, `${rotulo}: fora da tela`).toBeLessThanOrEqual(BORDA_DIREITA);
    }
    expect(p.right, "Pagar invade o ×").toBeLessThanOrEqual(x.left);
    await semRolagemNoMain(page, "Revenue");
    await foto("07-faturamento");

    // Controle: no computador, a linha é a de sempre e os botões voltam a texto.
    await page.setViewportSize({ width: 1280, height: 800 });
    expect(await linha.evaluate((el) => getComputedStyle(el).display)).toBe("table-row");
    expect((await medir(pagar)).height, "Pagar no computador").toBeLessThan(PISO_DE_TOQUE);
  });
});
