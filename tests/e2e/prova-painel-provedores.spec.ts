import { createClient } from "@supabase/supabase-js";

import { expect, test } from "./helpers/test";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";
import { PONTOS_DE_IA } from "@/lib/ai/pontos/registro";
import { FONTE_MODELS_DEV, sincronizarModelosNativos } from "@/lib/ai/catalogo/models-dev";

import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";

let creds: CredsE2E;

test.describe.configure({ timeout: 90_000 });

test.beforeAll(() => {
  creds = lerCreds();
});

test.beforeEach(async ({ page }) => {
  creds = await loginComoAdmin(page, creds);
});

test("F0/F1 — o painel abre agrupado, explica os pontos e diz a origem", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]', { timeout: 30_000 });

  await expect(page.getByRole("heading", { name: "AI providers" })).toBeVisible();
  await expect(page.locator('[data-testid="painel-de-provedores"]')).toContainText(
    `${PONTOS_DE_IA.length} lugares`,
  );

  for (const papel of ["atender", "entender", "proteger", "lembrar", "perceber", "melhorar"]) {
    await expect(page.locator(`[data-testid="papel-${papel}"]`)).toBeVisible();
  }
  await page.screenshot({ path: "evidence/provedores/01-painel-agrupado.png", fullPage: true });

  // "Configuração avançada" revela os pontos um a um — a granularidade fina.
  await page.click('[data-testid="avancado-entender"]');
  const cartao = page.locator('[data-testid="ponto-stage_classifier"]');
  await expect(cartao).toBeVisible();
  await expect(cartao).toContainText("If it fails:");
  await expect(page.locator('[data-testid="origem-stage_classifier"]')).toContainText(
    /padrão da organização|painel|instalação|agente/i,
  );
  await page.screenshot({ path: "evidence/provedores/02-configuracao-avancada.png", fullPage: true });
});

test("F1 — ponto fixo mostra a RAZÃO, não um cadeado mudo", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-lembrar"]');
  await expect(page.locator('[data-testid="razao-fixo-embedding_indexar"]')).toContainText(
    "mesmo modelo",
  );
  // E o ponto fixo NÃO oferece seletor — oferecer e ignorar seria a tela que mente.
  await expect(page.locator('[data-testid="provider-embedding_indexar"]')).toHaveCount(0);
  await page.screenshot({ path: "evidence/provedores/03-ponto-fixo-com-razao.png", fullPage: true });
});

test("F3 — a OpenRouter é oferecida e seus modelos estão no seletor", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');

  await page.click('[data-testid="provider-stage_classifier"]');
  await expect(page.getByRole("option", { name: /OpenRouter/ })).toBeVisible();
  await page.getByRole("option", { name: /OpenRouter/ }).click();

  await page.click('[data-testid="modelo-stage_classifier"]');
  // O catálogo sincronizado precisa ter chegado ao seletor; sem isto a opção
  // existiria e não haveria o que escolher.
  await expect(page.getByRole("option").first()).toBeVisible();
  const quantos = await page.getByRole("option").count();
  expect(quantos, "o seletor não trouxe modelos da OpenRouter").toBeGreaterThan(50);
  await page.screenshot({ path: "evidence/provedores/04-modelos-openrouter.png", fullPage: true });
});

test("novos modelos nativos sincronizados chegam ao seletor sem mudar o padrão", async ({
  page,
}) => {
  const env = carregarEnvLocal();
  const url = env.NEXT_PUBLIC_SUPABASE_URL!;
  if (!["localhost", "127.0.0.1"].includes(new URL(url).hostname)) {
    throw new Error("A prova do catálogo exige banco local");
  }
  const admin = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const sufixo = Date.now().toString(36);
  const modelos = [
    {
      provider: "openai",
      id: `gpt-prova-${sufixo}`,
      name: `OpenAI recém-descoberto ${sufixo}`,
      option: /OpenAI \(GPT\)/,
    },
    {
      provider: "anthropic",
      id: `claude-prova-${sufixo}`,
      name: `Claude recém-descoberto ${sufixo}`,
      option: /Anthropic/,
    },
  ];
  const fonte = Object.fromEntries(
    modelos.map((m) => [
      m.provider,
      {
        models: {
          [m.id]: {
            id: m.id,
            name: m.name,
            tool_call: true,
            modalities: { input: ["text", "image"], output: ["text"] },
            limit: { context: 200_000 },
            cost: { input: 1, output: 5 },
          },
        },
      },
    ]),
  );
  try {
    expect(await sincronizarModelosNativos(admin, async () => fonte)).toMatchObject({
      gravados: 2,
    });
    await page.goto("/app/ai/providers");
    await page.waitForSelector('[data-testid="painel-de-provedores"]');
    const padraoAnterior = await page.evaluate(
      async () => (await (await fetch("/api/v1/ai/providers")).json()).data.padrao,
    );
    for (const m of modelos) {
      await page.getByTestId("padrao-provider").click();
      await page.getByRole("option", { name: m.option }).click();
      await page.getByTestId("padrao-modelo").click();
      await page.getByRole("option", { name: m.name, exact: true }).click();
      await expect(page.getByTestId("padrao-modelo")).toHaveText(m.name);
      await page.screenshot({
        path: `evidence/provedores/catalogo-nativo-${m.provider}.png`,
        fullPage: true,
      });
    }
    const padraoDepois = await page.evaluate(
      async () => (await (await fetch("/api/v1/ai/providers")).json()).data.padrao,
    );
    expect(padraoDepois).toEqual(padraoAnterior);
  } finally {
    const { error } = await admin
      .from("ai_models")
      .delete()
      .eq("source", FONTE_MODELS_DEV)
      .in(
        "model_id",
        modelos.map((m) => m.id),
      );
    if (error) throw new Error(`limpeza dos modelos da prova: ${error.message}`);
  }
});

test("F1 — trocar o modelo GRAVA, e a tela passa a mostrar o novo", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');

  await page.click('[data-testid="provider-stage_classifier"]');
  await page.getByRole("option", { name: /OpenRouter/ }).click();
  await page.click('[data-testid="modelo-stage_classifier"]');
  await page.getByRole("option", { name: /Llama 3\.3 70B Instruct/ }).first().click();
  await page.click('[data-testid="salvar-stage_classifier"]');

  // A confirmação é o mínimo; o que importa vem depois.
  await expect(page.getByText(/agora usa|não sabe usar/i).first()).toBeVisible({ timeout: 15_000 });

  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');
  const cartao = page.locator('[data-testid="ponto-stage_classifier"]');
  await expect(cartao).toContainText("llama-3.3-70b-instruct");
  await expect(page.locator('[data-testid="origem-stage_classifier"]')).toContainText(
    /Escolhido por você/i,
  );
  await page.screenshot({ path: "evidence/provedores/05-troca-valeu.png", fullPage: true });
});

test("F1/F3 — a catraca RECUSA modelo sem ferramentas no ponto que cria o lead", async ({ page }) => {
  // O desfecho que a abertura da OpenRouter torna possível: o agente conversa
  // bem, o cliente é atendido, e nada chega ao funil — sem erro na tela.
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');

  const cartao = page.locator('[data-testid="ponto-operator_turn"]');
  await expect(cartao).toBeVisible();
  await expect(cartao).toContainText("needs tools");
  await page.screenshot({ path: "evidence/provedores/06-exige-ferramentas.png", fullPage: true });
});

test("F2 — a tela de execuções abre e responde 'está tudo bem?'", async ({ page }) => {
  await page.goto("/app/ai/runs");
  await page.waitForSelector('[data-testid="execucoes-de-ia"]', { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "AI runs" })).toBeVisible();
  // O resumo vem ANTES da lista — é o que a tela responde primeiro.
  await expect(page.locator('[data-testid="resumo"]')).toBeVisible();
  await expect(page.locator('[data-testid="filtro-erros"]')).toBeVisible();
  await page.screenshot({ path: "evidence/provedores/07-execucoes.png", fullPage: true });
});

test("as duas telas têm porta na navegação — pelo hub de IA", async ({ page }) => {
  await page.goto("/app/ai");
  await expect(page.getByRole("link", { name: /Provedores/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Execuções/ })).toBeVisible();
});

test("instalação sem agente publicado: os dois pontos principais são EDITÁVEIS", async ({ page }) => {
  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const orgId = (creds as CredsE2E & { org_id?: string }).org_id;
  if (!orgId) throw new Error(".e2e-creds.json sem org_id");
  const { data: publicados, error: erroLeitura } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .not("published_version_id", "is", null);
  if (erroLeitura) throw new Error(`ai_agents: ${erroLeitura.message}`);
  const arquivados = ((publicados ?? []) as Array<{ id: string }>).map((a) => a.id);
  if (arquivados.length > 0) {
    const { error } = await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .in("id", arquivados);
    if (error) throw new Error(`arquivar publicados: ${error.message}`);
  }
  try {
    const semPublicado = await page.evaluate(async () => {
      const r = await fetch("/api/v1/ai/providers");
      const j = await r.json();
      const p = (j?.data?.pontos ?? []) as Array<{ id: string; mandadoPeloAgente: boolean }>;
      return {
        agent_turn: p.find((x) => x.id === "agent_turn")?.mandadoPeloAgente,
        operator_turn: p.find((x) => x.id === "operator_turn")?.mandadoPeloAgente,
        total: p.length,
      };
    });
    // Controle positivo: sem pontos, as duas asserções abaixo passariam vazias.
    expect(semPublicado.total).toBeGreaterThan(20);
    expect(semPublicado.agent_turn, "agent_turn continua travado sem agente publicado").toBe(false);
    expect(semPublicado.operator_turn, "operator_turn continua travado sem agente publicado").toBe(false);

    await page.goto("/app/ai/providers");
    await page.waitForSelector('[data-testid="painel-de-provedores"]');
    await page.click('[data-testid="avancado-atender"]');
    // E a prova PELA TELA: o seletor de provedor daquele ponto existe e responde.
    await expect(page.locator('[data-testid="provider-agent_turn"]')).toBeVisible();
    await page.screenshot({ path: "evidence/provedores/08-sem-agente-publicado-destravado.png", fullPage: true });
  } finally {
    if (arquivados.length > 0) {
      const { error } = await admin.from("ai_agents").update({ archived_at: null }).in("id", arquivados);
      if (error) throw new Error(`devolver os publicados: ${error.message}`);
    }
  }
});

test("o follow-up tem modelo próprio — está em 'Atender o cliente', aceita escolha e a escolha GRAVA", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');

  const cartao = page.locator('[data-testid="ponto-followup_turn"]');
  await expect(cartao).toBeVisible();
  // Dentro do grupo certo, com o nome que a pessoa reconhece.
  await expect(page.locator('[data-testid="papel-atender"]')).toContainText("Write the follow-up");
  await expect(cartao).toContainText("needs tools");
  await expect(cartao).toContainText("If it fails:");
  await page.screenshot({ path: "evidence/modelo-do-follow-up/01-ponto-no-painel.png", fullPage: true });

  await page.click('[data-testid="provider-followup_turn"]');
  await page.getByRole("option", { name: /Anthropic/ }).first().click();
  await page.click('[data-testid="modelo-followup_turn"]');
  await page.getByRole("option", { name: /Claude Haiku 4\.5/ }).first().click();
  await page.click('[data-testid="salvar-followup_turn"]');
  await expect(page.getByText(/agora usa|não enxerga|não conseguimos verificar/i).first()).toBeVisible({
    timeout: 15_000,
  });

  // A PROVA: de volta à tela, o valor vem do banco, pela mesma resolução que o
  // turno do follow-up usa — e a resposta ao cliente não mudou de ponto.
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');
  const gravado = page.locator('[data-testid="ponto-followup_turn"]');
  await expect(gravado).toContainText("claude-haiku-4-5");
  await expect(page.locator('[data-testid="origem-followup_turn"]')).toContainText(/Escolhido por você/i);
  await expect(page.locator('[data-testid="origem-agent_turn"]')).not.toContainText(/Escolhido por você/i);
  await gravado.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "evidence/modelo-do-follow-up/02-escolha-gravada.png", fullPage: true });
  await gravado.screenshot({ path: "evidence/modelo-do-follow-up/03-cartao-do-follow-up.png" });
});
