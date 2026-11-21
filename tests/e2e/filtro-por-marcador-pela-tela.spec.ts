import { randomInt, randomUUID } from "node:crypto";

import { test, type Page } from "./helpers/test";

import {
  abreConversa,
  abreQuadro,
  admin,
  captura,
  creds,
  expect,
  insere,
  login,
  registra,
  type Creds,
} from "./qa-l12-comum";

const SUFIXO = `${Date.now()}`.slice(-7);

let c: Creds;
let canal = "";
const conversas: string[] = [];
const contatos: string[] = [];
let funil = "";

/** Cria contato + conversa aberta + uma mensagem de entrada (a lista precisa dela). */
async function conversaDe(nome: string): Promise<{ contato: string; conversa: string }> {
  const contato = await insere("contacts", {
    organization_id: c.org_id,
    name: nome,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
    tags: [],
  });
  const conversa = await insere("conversations", {
    organization_id: c.org_id,
    contact_id: contato,
    channel_session_id: canal,
    status: "open",
    tags: [],
  });
  await insere("messages", {
    organization_id: c.org_id,
    contact_id: contato,
    conversation_id: conversa,
    channel_session_id: canal,
    direction: "inbound",
    type: "text",
    status: "received",
    body: `Olá, aqui é ${nome}`,
    sent_at: new Date().toISOString(),
  });
  contatos.push(contato);
  conversas.push(conversa);
  return { contato, conversa };
}

const itemDaLista = (page: Page, conversaId: string) =>
  page.locator(`button[data-conversation-id="${conversaId}"]`);

/** Marca pelo campo de um dos editores e espera o PATCH voltar 200. */
async function marcar(page: Page, campo: string, rota: string, tag: string): Promise<void> {
  const resposta = page.waitForResponse(
    (r) => r.url().includes(rota) && r.request().method() === "PATCH",
  );
  const entrada = page.getByLabel(campo);
  await entrada.fill(tag);
  await entrada.press("Enter");
  const r = await resposta;
  registra(`filtro-pela-tela · PATCH ${rota} (${tag}) = ${r.status()}`);
  expect(r.status(), `gravar "${tag}" pelo campo "${campo}"`).toBe(200);
}

/** Troca de conversa SEM recarregar: busca pelo nome e clica no item. */
async function irPelaLista(page: Page, nome: string, conversaId: string): Promise<void> {
  const busca = page.getByLabel("Search conversations");
  await busca.fill(nome);
  await itemDaLista(page, conversaId).click();
  await expect(itemDaLista(page, conversaId)).toHaveAttribute("aria-current", "true");
  await busca.fill("");
}

test.describe("filtro por marcador, pela tela", () => {
  test.describe.configure({ timeout: 300_000 });

  test.beforeAll(async () => {
    test.setTimeout(300_000);
    c = creds();
    canal = await insere("channel_sessions", {
      organization_id: c.org_id,
      waha_session_name: `qa-filtro-tela-${randomUUID()}`,
      display_name: "Canal QA filtro por marcador",
      status: "WORKING",
      webhook_secret_encrypted: "\\x00",
    });
  });

  test.afterAll(async () => {
    if (conversas.length) await admin.from("conversations").delete().in("id", conversas);
    if (funil) await admin.from("crm_pipelines").delete().eq("id", funil);
    if (contatos.length) await admin.from("contacts").delete().in("id", contatos);
    if (canal) await admin.from("channel_sessions").delete().eq("id", canal);
  });

  test("Inbox (#1206): o seletor oferece as duas caixas e cada marcador acha a sua conversa", async ({
    page,
  }) => {
    const nomeConversa = `Filtro Conversa ${SUFIXO}`;
    const nomeContato = `Filtro Contato ${SUFIXO}`;
    const nomeNeutro = `Filtro Neutro ${SUFIXO}`;
    const tagDaConversa = `retorno-${SUFIXO}`;
    const tagDoContato = `vip-${SUFIXO}`;

    const a = await conversaDe(nomeConversa);
    const b = await conversaDe(nomeContato);
    const n = await conversaDe(nomeNeutro);

    const erros: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") erros.push(`console.error :: ${m.text().slice(0, 200)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) erros.push(`HTTP ${r.status()} :: ${r.url().slice(0, 140)}`);
    });
    page.on("requestfailed", (r) => {
      erros.push(`requestfailed :: ${r.url().slice(0, 140)} :: ${r.failure()?.errorText ?? "?"}`);
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __filtro?: string[] };
      w.__filtro = [];
      const conta = () => document.querySelectorAll('[role="menuitemcheckbox"]').length;
      const marca = (verbo: string, alvo: string) =>
        w.__filtro!.length < 400 &&
        w.__filtro!.push(
          `${performance.now().toFixed(0)}ms ${verbo} ${alvo} | menu=${
            document.querySelectorAll('[role="menu"]').length
          } options=${conta()} altura=${document.body.scrollHeight} viewport=${window.innerHeight}`,
        );
      const interessa = (nó: Node): string | null => {
        if (!(nó instanceof Element)) return null;
        const papel = nó.getAttribute("role");
        if (papel === "menuitemcheckbox" || papel === "menu") return `${papel}:${nó.textContent?.trim().slice(0, 40) ?? ""}`;
        const dentro = nó.querySelector('[role="menu"], [role="menuitemcheckbox"]');
        return dentro ? `ancestral-de:${dentro.getAttribute("role")}` : null;
      };
      new MutationObserver((lista) => {
        for (const m of lista) {
          for (const nó of m.removedNodes) {
            const q = interessa(nó);
            if (q) marca("SAIU", q);
          }
          for (const nó of m.addedNodes) {
            const q = interessa(nó);
            if (q) marca("entrou", q);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener("resize", () => marca("resize", `${window.innerWidth}x${window.innerHeight}`));
      document.addEventListener("focusin", (e) =>
        marca("focusin", (e.target as Element)?.tagName ?? "?"), true);
    });

    await login(page, c.users.manager!.email, c.password);
    await abreConversa(page, a.conversa);
    await page.getByRole("tab", { name: /^Todas/ }).click();

    // 1. Caixa da CONVERSA, pelo editor da conversa.
    await marcar(page, "Add tag to conversation", `/conversations/${a.conversa}`, tagDaConversa);

    // 2. Caixa do CONTATO, noutra conversa — sem recarregar.
    await irPelaLista(page, nomeContato, b.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await marcar(page, "Add tag to contact", "/contacts/", tagDoContato);

    // 3. O seletor oferece a UNIÃO dos dois vocabulários.
    const seletor = page.getByRole("button", { name: "Filter by tag" });
    await seletor.click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagDaConversa, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true })).toBeVisible();

    const olha = async (marco: string) => {
      const s = await page.evaluate(() => ({
        menu: document.querySelectorAll('[role="menu"]').length,
        opcoes: [...document.querySelectorAll('[role="menuitemcheckbox"]')].map((o) => o.textContent?.trim() ?? ""),
        altura: document.body.scrollHeight,
        viewport: window.innerHeight,
      }));
      registra(
        `filtro-instrumento · ${marco} · menu=${s.menu} opcoes=[${s.opcoes.join("|")}] altura=${s.altura} viewport=${s.viewport}`,
      );
    };
    await olha("antes-do-screenshot");
    await captura(page, "filtro-tela-01-inbox-uniao-dos-vocabularios");
    await olha("depois-do-screenshot");

    try {
      await page
        .getByRole("menuitemcheckbox", { name: tagDoContato, exact: true })
        .click({ timeout: 15_000 });
      registra("filtro-instrumento · clique OK");
    } catch (e) {
      registra(`filtro-instrumento · clique FALHOU :: ${(e as Error).message.split("\n")[0]}`);
    }
    const filme = await page.evaluate(
      () => (window as unknown as { __filtro?: string[] }).__filtro ?? [],
    );
    registra(`filtro-instrumento · FILME (${filme.length} mutações, últimas 80):`);
    for (const linha of filme.slice(-80)) registra(`filtro-instrumento ·   ${linha}`);
    registra(`filtro-instrumento · ERROS (${erros.length}):`);
    for (const linha of erros) registra(`filtro-instrumento ·   ${linha}`);
    await olha("depois-do-clique");
    // O menu de checkbox marca e NÃO fecha (#1274): fecha-se para a lista voltar
    // a ser alcançável (o Radix marca o resto da página com aria-hidden).
    await page.keyboard.press("Escape");
    await expect(itemDaLista(page, b.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemDaLista(page, a.conversa)).toHaveCount(0);
    await expect(itemDaLista(page, n.conversa)).toHaveCount(0);
    await captura(page, "filtro-tela-02-inbox-pelo-contato");

    await seletor.click();
    await page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagDaConversa, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(itemDaLista(page, a.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemDaLista(page, b.conversa)).toHaveCount(0);
    await expect(itemDaLista(page, n.conversa)).toHaveCount(0);
    await captura(page, "filtro-tela-03-inbox-pela-conversa");
  });

  test("ABLAÇÃO (experimento): o mesmo caso SEM o captura() antes do clique", async ({
    page,
  }) => {
    const nomeConversa = `Filtro Conversa ${SUFIXO}b`;
    const nomeContato = `Filtro Contato ${SUFIXO}b`;
    const nomeNeutro = `Filtro Neutro ${SUFIXO}b`;
    const tagDaConversa = `retorno-${SUFIXO}b`;
    const tagDoContato = `vip-${SUFIXO}b`;

    const a = await conversaDe(nomeConversa);
    const b = await conversaDe(nomeContato);
    const n = await conversaDe(nomeNeutro);

    const erros: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") erros.push(`console.error :: ${m.text().slice(0, 200)}`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) erros.push(`HTTP ${r.status()} :: ${r.url().slice(0, 140)}`);
    });
    page.on("requestfailed", (r) => {
      erros.push(`requestfailed :: ${r.url().slice(0, 140)} :: ${r.failure()?.errorText ?? "?"}`);
    });
    await page.addInitScript(() => {
      const w = window as unknown as { __filtro?: string[] };
      w.__filtro = [];
      const conta = () => document.querySelectorAll('[role="menuitemcheckbox"]').length;
      const marca = (verbo: string, alvo: string) =>
        w.__filtro!.length < 400 &&
        w.__filtro!.push(
          `${performance.now().toFixed(0)}ms ${verbo} ${alvo} | menu=${
            document.querySelectorAll('[role="menu"]').length
          } options=${conta()} altura=${document.body.scrollHeight} viewport=${window.innerHeight}`,
        );
      const interessa = (nó: Node): string | null => {
        if (!(nó instanceof Element)) return null;
        const papel = nó.getAttribute("role");
        if (papel === "menuitemcheckbox" || papel === "menu") return `${papel}:${nó.textContent?.trim().slice(0, 40) ?? ""}`;
        const dentro = nó.querySelector('[role="menu"], [role="menuitemcheckbox"]');
        return dentro ? `ancestral-de:${dentro.getAttribute("role")}` : null;
      };
      new MutationObserver((lista) => {
        for (const m of lista) {
          for (const nó of m.removedNodes) {
            const q = interessa(nó);
            if (q) marca("SAIU", q);
          }
          for (const nó of m.addedNodes) {
            const q = interessa(nó);
            if (q) marca("entrou", q);
          }
        }
      }).observe(document.documentElement, { childList: true, subtree: true });
      window.addEventListener("resize", () => marca("resize", `${window.innerWidth}x${window.innerHeight}`));
      document.addEventListener("focusin", (e) =>
        marca("focusin", (e.target as Element)?.tagName ?? "?"), true);
    });

    await login(page, c.users.manager!.email, c.password);
    await abreConversa(page, a.conversa);
    await page.getByRole("tab", { name: /^Todas/ }).click();

    // 1. Caixa da CONVERSA, pelo editor da conversa.
    await marcar(page, "Add tag to conversation", `/conversations/${a.conversa}`, tagDaConversa);

    // 2. Caixa do CONTATO, noutra conversa — sem recarregar.
    await irPelaLista(page, nomeContato, b.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await marcar(page, "Add tag to contact", "/contacts/", tagDoContato);

    // 3. O seletor oferece a UNIÃO dos dois vocabulários.
    const seletor = page.getByRole("button", { name: "Filter by tag" });
    await seletor.click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagDaConversa, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true })).toBeVisible();

    const olha = async (marco: string) => {
      const s = await page.evaluate(() => ({
        menu: document.querySelectorAll('[role="menu"]').length,
        opcoes: [...document.querySelectorAll('[role="menuitemcheckbox"]')].map((o) => o.textContent?.trim() ?? ""),
        altura: document.body.scrollHeight,
        viewport: window.innerHeight,
      }));
      registra(
        `ablacao-instrumento · ${marco} · menu=${s.menu} opcoes=[${s.opcoes.join("|")}] altura=${s.altura} viewport=${s.viewport}`,
      );
    };
    // ← A ABLAÇÃO: nenhuma screenshot aqui. É a ÚNICA diferença para o caso A.
    await olha("sem-screenshot-no-ponto-critico");

    let falhaDoClique: Error | null = null;
    try {
      await page
        .getByRole("menuitemcheckbox", { name: tagDoContato, exact: true })
        .click({ timeout: 15_000 });
      registra("ablacao-instrumento · clique OK");
    } catch (e) {
      falhaDoClique = e as Error;
      registra(`ablacao-instrumento · clique FALHOU :: ${falhaDoClique.message.split("\n")[0]}`);
    }
    const filme = await page.evaluate(
      () => (window as unknown as { __filtro?: string[] }).__filtro ?? [],
    );
    registra(`ablacao-instrumento · FILME (${filme.length} mutações, últimas 80):`);
    for (const linha of filme.slice(-80)) registra(`ablacao-instrumento ·   ${linha}`);
    registra(`ablacao-instrumento · ERROS (${erros.length}):`);
    for (const linha of erros) registra(`ablacao-instrumento ·   ${linha}`);
    await olha("depois-do-clique");
    await captura(page, "ablacao-filtro-tela-01-uniao-dos-vocabularios-tardia");
    if (falhaDoClique) throw falhaDoClique;
    // O menu de checkbox marca e NÃO fecha (#1274): fecha-se para a lista voltar
    // a ser alcançável (o Radix marca o resto da página com aria-hidden).
    await page.keyboard.press("Escape");
    await expect(itemDaLista(page, b.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemDaLista(page, a.conversa)).toHaveCount(0);
    await expect(itemDaLista(page, n.conversa)).toHaveCount(0);
    await captura(page, "ablacao-filtro-tela-02-inbox-pelo-contato");

    await seletor.click();
    await page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagDaConversa, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(itemDaLista(page, a.conversa)).toBeVisible({ timeout: 30_000 });
    await expect(itemDaLista(page, b.conversa)).toHaveCount(0);
    await expect(itemDaLista(page, n.conversa)).toHaveCount(0);
    await captura(page, "ablacao-filtro-tela-03-inbox-pela-conversa");
  });

  test("Funil (#1208): o marcador do contato E o da conversa filtram o quadro", async ({
    page,
  }) => {
    const nome = `Filtro Funil ${SUFIXO}`;
    const cardMarcado = `Card Marcado ${SUFIXO}`;
    const cardNeutro = `Card Neutro ${SUFIXO}`;
    const tagDoContato = `obra-${SUFIXO}`;
    const soNaConversa = `so-conversa-${SUFIXO}`;

    const alvo = await conversaDe(nome);
    const neutro = await conversaDe(`Filtro Funil Neutro ${SUFIXO}`);

    funil = await insere("crm_pipelines", {
      organization_id: c.org_id,
      name: `Funil filtro por marcador ${SUFIXO}`,
      slug: `qa-filtro-tela-${SUFIXO}`,
    });
    const etapa = await insere("crm_stages", {
      organization_id: c.org_id,
      pipeline_id: funil,
      name: "Contato feito",
      slug: `contato-${SUFIXO}`,
      position: 1000,
    });
    for (const [titulo, contato, posicao] of [
      [cardMarcado, alvo.contato, 1000],
      [cardNeutro, neutro.contato, 2000],
    ] as [string, string, number][]) {
      await insere("crm_leads", {
        organization_id: c.org_id,
        pipeline_id: funil,
        stage_id: etapa,
        contact_id: contato,
        title: titulo,
        position_in_stage: posicao,
        source: "manual",
      });
    }

    // Marca pelo Inbox: a PESSOA em "Tags do contato", e a CONVERSA à parte.
    await login(page, c.users.manager!.email, c.password);
    await abreConversa(page, alvo.conversa);
    await page.getByRole("button", { name: "Contact tags", exact: true }).click();
    await marcar(page, "Add tag to contact", "/contacts/", tagDoContato);
    await marcar(page, "Add tag to conversation", `/conversations/${alvo.conversa}`, soNaConversa);

    // O quadro, com os dois cards.
    await abreQuadro(page, funil, cardMarcado);
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutro}` })).toBeVisible();

    await page.getByRole("button", { name: "Tag: all" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true })).toBeVisible({
      timeout: 30_000,
    });
    // O da CONVERSA também é oferecido: é a terceira caixa, e o dono decidiu
    // que ela filtra o quadro (doc 40, item 7, 19/09).
    await expect(page.getByRole("menuitemcheckbox", { name: soNaConversa, exact: true })).toBeVisible();
    await captura(page, "filtro-tela-04-quadro-oferece-o-do-contato-e-o-da-conversa");

    await page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutro}` })).toHaveCount(0);
    await captura(page, "filtro-tela-05-quadro-filtrado-pelo-contato");

    const rscDoFunil = (url: URL) =>
      url.pathname === `/app/pipelines/${funil}` && url.searchParams.has("_rsc");
    await page.route(rscDoFunil, async (rota) => {
      await new Promise((r) => setTimeout(r, 1_500));
      // A navegação que o clique seguinte descartou teve o fetch cancelado
      // pelo próprio Next: a rota dela chega aqui já encerrada. Só esse caso.
      await rota.continue().catch((erro: unknown) => {
        if (!String(erro).includes("Route is already handled")) throw erro;
      });
    });
    await page.getByRole("button", { name: `Tag: ${tagDoContato}`, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: tagDoContato, exact: true }).click();
    await page.getByRole("menuitemcheckbox", { name: soNaConversa, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutro}` })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`\\?tag=${soNaConversa}$`), { timeout: 30_000 });
    await page.unroute(rscDoFunil);
    await expect(page.getByRole("button", { name: `Tag: ${soNaConversa}`, exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: `Negócio: ${cardMarcado}` })).toBeVisible();
    await expect(page.getByRole("group", { name: `Negócio: ${cardNeutro}` })).toHaveCount(0);
    await captura(page, "filtro-tela-06-quadro-filtrado-pela-conversa");
  });
});
