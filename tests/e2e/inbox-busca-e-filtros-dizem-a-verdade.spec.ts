import { expect, test } from "./helpers/test";

import { esperarCacheCurtoVencer, esperarEscritaDeFora } from "./helpers/cache-curto";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const CAMPO_DE_BUSCA = "Search conversations";

test.describe.configure({ timeout: 60_000 });

test.beforeEach(async ({ page }) => {
  await loginComoAdmin(page, lerCreds());
  await page.goto("/app/inbox");
  await expect(page.getByLabel(CAMPO_DE_BUSCA)).toBeVisible();
});

test("uma letra só não gera erro na tela nem requisição", async ({ page }) => {
  const pedidos: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/conversations?")) pedidos.push(r.url());
  });

  await page.getByLabel(CAMPO_DE_BUSCA).fill("a");
  await page.waitForTimeout(600); // o debounce é de 250 ms

  expect(
    pedidos.filter((u) => u.includes("search=")),
    "a tela pediu a busca que a rota recusa",
  ).toEqual([]);
  await expect(
    page.getByText(/erro|falhou|internal/i),
    "apareceu erro ao digitar a primeira letra",
  ).toHaveCount(0);
});

test("CONTROLE: com dois caracteres a busca VAI ao servidor", async ({ page }) => {
  // Sem este caso, uma tela que nunca buscasse passaria no de cima.
  const pedidos: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("search=")) pedidos.push(r.url());
  });

  await page.getByLabel(CAMPO_DE_BUSCA).fill("an");
  await expect
    .poll(() => pedidos.length, { timeout: 5_000 })
    .toBeGreaterThan(0);
});

test("o placeholder promete o que a busca faz — a ÚLTIMA mensagem", async ({ page }) => {
  await expect(page.getByLabel(CAMPO_DE_BUSCA)).toHaveAttribute(
    "placeholder",
    /última mensagem/i,
  );
});

test("lista vazia por filtro NÃO se passa por caixa vazia, e mantém a saída", async ({
  page,
}) => {
  // Termo que não casa nada: a lista zera POR FILTRO, não por ausência.
  await page.getByLabel(CAMPO_DE_BUSCA).fill("zzqqxxnaoexiste");

  await expect(
    page.getByText(/Sem conversas por aqui/i),
    "a tela afirmou caixa vazia com um filtro ativo",
  ).toHaveCount(0);
  await expect(page.getByText(/Nenhuma conversa com esses filtros/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /Limpar filtros/i })).toBeVisible();
});

test('"Limpar filtros" devolve a lista e MANTÉM a aba', async ({ page }) => {
  await page.getByLabel(CAMPO_DE_BUSCA).fill("zzqqxxnaoexiste");
  await expect(page.getByRole("button", { name: /Limpar filtros/i })).toBeVisible();

  await page.getByRole("button", { name: /Limpar filtros/i }).click();

  await expect(page.getByLabel(CAMPO_DE_BUSCA)).toHaveValue("");
  await expect(
    page.getByText(/Nenhuma conversa com esses filtros/i),
  ).toHaveCount(0);
});

test('"Não lidos" VAI ao servidor — o defeito era filtrar a página carregada', async ({
  page,
}) => {
  const comUnread: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("unread=true")) comUnread.push(r.url());
  });

  await page.getByRole("button", { name: /Não lidos/i }).click();

  await expect
    .poll(() => comUnread.length, { timeout: 5_000 })
    .toBeGreaterThan(0);
});

test("trocar de aba logo após digitar NÃO volta à aba anterior", async ({ page }) => {
  // O timer do debounce é de 250 ms; a troca acontece dentro da janela.
  await page.getByLabel(CAMPO_DE_BUSCA).fill("teste");
  await page.getByRole("tab", { name: /Todas/i }).click();
  await page.waitForTimeout(600);

  await expect(
    page.getByRole("tab", { name: /Todas/i }),
    "o debounce desfez a troca de aba",
  ).toHaveAttribute("aria-selected", "true");
});

test('a aba "Fechadas" mostra número', async ({ page }) => {
  const aberta = await page.request.post("/api/v1/conversations/open-with-contact", {
    data: { phone_number: `+5511${Date.now().toString().slice(-9)}`, name: "Arquivo do teste" },
  });
  expect(aberta.ok(), await aberta.text()).toBe(true);
  const { data: conversa } = await aberta.json();

  const fechada = await page.request.patch(`/api/v1/conversations/${conversa.conversation_id}`, {
    data: { status: "closed" },
  });
  expect(fechada.ok(), await fechada.text()).toBe(true);

  await page.reload();
  await expect(page.getByRole("tab", { name: /Fechadas/i })).toHaveText(/\d/);
});

test("número e Não lidos sobrevivem à recarga e permanecem na sua organização", async ({ page }) => {
  // +2 TTLs do cache curto (#3696): os vínculos novos chegarem, e a limpeza.
  test.setTimeout(240_000);
  const { randomUUID } = await import("node:crypto");
  const { mkdirSync } = await import("node:fs");
  const { createClient } = await import("@supabase/supabase-js");
  const { credenciaisSupabaseDeTeste } = await import("../../scripts/lib/env-de-teste");
  const c = credenciaisSupabaseDeTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(c.url).hostname);
  const db = createClient(c.url, c.serviceRole, { auth: { persistSession: false } });
  const usuario = lerCreds().users.admin as { email: string; id: string };
  const orgs: string[] = [];
  const sufixo = randomUUID().slice(0, 8);
  const inserir = async (tabela: string, dados: Record<string, unknown>): Promise<string> => {
    const { data, error } = await db.from(tabela).insert(dados).select("id").single();
    expect(error).toBeNull();
    return data!.id as string;
  };
  const trocar = async (id: string) => {
    const seletor = page.getByTestId("tenant-switcher");
    await seletor.click();
    await page.getByTestId(`tenant-switcher-item-${id}`).click();
    await expect(seletor).toBeEnabled();
    await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === "active_org")?.value).toBe(id);
  };
  const numero = page.getByRole("combobox", { name: "Filter by WhatsApp number" });
  const naoLidos = page.getByRole("button", { name: "Unread", exact: true });
  try {
    const canais: { org: string; id: string; nome: string }[] = [];
    for (const letra of ["A", "B"]) {
      const org = await inserir("organizations", {
        slug: `filtros-${letra.toLowerCase()}-${sufixo}`,
        display_name: `Filtros ${letra} ${sufixo}`, legal_name: `Filtros ${letra}`,
        onboarded_at: new Date().toISOString(),
      });
      orgs.push(org);
      const vinculo = await db.from("user_organizations").insert({
        organization_id: org, user_id: usuario.id, role: "admin", accepted_at: new Date().toISOString(),
      });
      expect(vinculo.error).toBeNull();
      // Após excluir o escolhido, ainda ficam dois números. Com apenas um,
      // o seletor some por contrato quando a pessoa limpa o filtro removido.
      for (const reserva of [0, 1, 2]) {
        const nome = `Número ${letra}${reserva ? ` reserva ${reserva}` : ""} ${sufixo}`;
        const id = await inserir("channel_sessions", {
          organization_id: org, display_name: nome, waha_session_name: `filtros-${randomUUID()}`,
          status: "WORKING", webhook_secret_encrypted: "\\x00",
        });
        if (!reserva) canais.push({ org, id, nome });
      }
    }
    await esperarEscritaDeFora(async () => {
      await page.reload();
      await page.getByTestId("tenant-switcher").click({ timeout: 3_000 });
      await expect(page.getByTestId(`tenant-switcher-item-${canais[1]!.org}`)).toBeVisible({ timeout: 3_000 });
      await page.keyboard.press("Escape");
      // Escape inicia a saída: espere o menu antigo desmontar antes de reabrir.
      // Durante a animação o item ainda existe e pode ser escolhido pelo locator.
      await expect(page.getByTestId(`tenant-switcher-item-${canais[1]!.org}`)).toHaveCount(0);
    });
    await trocar(canais[0]!.org);
    await numero.click();
    await page.getByRole("option", { name: canais[0]!.nome, exact: true }).click();
    await naoLidos.click();
    await expect(naoLidos).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await expect(numero).toHaveText(canais[0]!.nome);
    await expect(naoLidos).toHaveAttribute("aria-pressed", "true");

    await trocar(canais[1]!.org);
    await expect(numero).toHaveText("All numbers");
    await expect(naoLidos).toHaveAttribute("aria-pressed", "false");
    await numero.click();
    await page.getByRole("option", { name: canais[1]!.nome, exact: true }).click();
    await trocar(canais[0]!.org);
    await expect(numero).toHaveText(canais[0]!.nome);
    await expect(naoLidos).toHaveAttribute("aria-pressed", "true");
    await trocar(canais[1]!.org);
    await expect(numero).toHaveText(canais[1]!.nome);
    await expect(naoLidos).toHaveAttribute("aria-pressed", "false");

    const removido = await db.from("channel_sessions").delete().eq("organization_id", canais[1]!.org).eq("id", canais[1]!.id);
    expect(removido.error).toBeNull();
    await page.reload();
    await expect(numero).toHaveText("Number removed");
    mkdirSync("evidence/antigos-core-3402", { recursive: true });
    await page.screenshot({ path: "evidence/antigos-core-3402/numero-removido.png" });
    await page.getByRole("button", { name: "Clear filters", exact: true }).click();
    await page.reload();
    await expect(numero).toHaveText("All numbers");
    await trocar(canais[0]!.org);
    await expect(numero).toHaveText(canais[0]!.nome);
    await expect(naoLidos).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: "evidence/antigos-core-3402/filtros-restaurados.png" });

    // Restrição do navegador declarada: bloqueia só o armazenamento, sem
    // substituir a rota, a UI ou os filtros que a pessoa escolhe nesta visita.
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new DOMException("Blocked", "SecurityError"); } });
    });
    await page.reload();
    await expect(naoLidos).toHaveAttribute("aria-pressed", "false");
    await naoLidos.click();
    await expect(naoLidos).toHaveAttribute("aria-pressed", "true");
    await numero.click();
    await page.getByRole("option", { name: canais[0]!.nome, exact: true }).click();
    await expect(numero).toHaveText(canais[0]!.nome);
  } finally {
    const limpezas = await Promise.allSettled(orgs.map((id) => db.from("organizations").delete().eq("id", id)));
    expect(limpezas.every((r) => r.status === "fulfilled" && r.value.error === null), "limpeza das organizações da própria spec").toBe(true);
    // A próxima spec do `e2e-admin` não pode herdar do cache as organizações apagadas.
    await esperarCacheCurtoVencer();
  }
});
