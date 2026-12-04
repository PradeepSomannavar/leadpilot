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

test("F0/F1 — the panel opens grouped, explains the points and tells the origin", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]', { timeout: 30_000 });

  await expect(page.getByRole("heading", { name: "AI providers" })).toBeVisible();
  await expect(page.locator('[data-testid="painel-de-provedores"]')).toContainText(
    `${PONTOS_DE_IA.length} lugares`,
  );

  for (const role of ["atender", "entender", "proteger", "lembrar", "perceber", "melhorar"]) {
    await expect(page.locator(`[data-testid="papel-${role}"]`)).toBeVisible();
  }
  await page.screenshot({ path: "evidence/provedores/01-painel-agrupado.png", fullPage: true });

  await page.click('[data-testid="avancado-entender"]');
  const card = page.locator('[data-testid="ponto-stage_classifier"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("If it fails:");
  await expect(page.locator('[data-testid="origem-stage_classifier"]')).toContainText(
    /padrão da organização|painel|instalação|agente/i,
  );
  await page.screenshot({ path: "evidence/provedores/02-configuracao-avancada.png", fullPage: true });
});

test("F1 — fixed point shows the REASON, not a dumb lock", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-lembrar"]');
  await expect(page.locator('[data-testid="razao-fixo-embedding_indexar"]')).toContainText(
    "mesmo modelo",
  );
  await expect(page.locator('[data-testid="provider-embedding_indexar"]')).toHaveCount(0);
  await page.screenshot({ path: "evidence/provedores/03-ponto-fixo-com-razao.png", fullPage: true });
});

test("F3 — OpenRouter is offered and its models are in the selector", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');

  await page.click('[data-testid="provider-stage_classifier"]');
  await expect(page.getByRole("option", { name: /OpenRouter/ })).toBeVisible();
  await page.getByRole("option", { name: /OpenRouter/ }).click();

  await page.click('[data-testid="modelo-stage_classifier"]');
  await expect(page.getByRole("option").first()).toBeVisible();
  const howMany = await page.getByRole("option").count();
  expect(howMany, "o seletor não trouxe modelos da OpenRouter").toBeGreaterThan(50);
  await page.screenshot({ path: "evidence/provedores/04-modelos-openrouter.png", fullPage: true });
});

test("new synchronized native models arrive in the selector without changing the default", async ({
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
  const suffix = Date.now().toString(36);
  const templates = [
    {
      provider: "openai",
      id: `gpt-prova-${suffix}`,
      name: `OpenAI recém-descoberto ${suffix}`,
      option: /OpenAI \(GPT\)/,
    },
    {
      provider: "anthropic",
      id: `claude-prova-${suffix}`,
      name: `Claude recém-descoberto ${suffix}`,
      option: /Anthropic/,
    },
  ];
  const source = Object.fromEntries(
    templates.map((m) => [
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
    expect(await sincronizarModelosNativos(admin, async () => source)).toMatchObject({
      gravados: 2,
    });
    await page.goto("/app/ai/providers");
    await page.waitForSelector('[data-testid="painel-de-provedores"]');
    const padraoPrevious = await page.evaluate(
      async () => (await (await fetch("/api/v1/ai/providers")).json()).data.padrao,
    );
    for (const m of templates) {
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
    const padraoAfter = await page.evaluate(
      async () => (await (await fetch("/api/v1/ai/providers")).json()).data.padrao,
    );
    expect(padraoAfter).toEqual(padraoPrevious);
  } finally {
    const { error } = await admin
      .from("ai_models")
      .delete()
      .eq("source", FONTE_MODELS_DEV)
      .in(
        "model_id",
        templates.map((m) => m.id),
      );
    if (error) throw new Error(`limpeza dos modelos da prova: ${error.message}`);
  }
});

test("F1 — change the model RECORDS, and the screen starts showing the new", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');

  await page.click('[data-testid="provider-stage_classifier"]');
  await page.getByRole("option", { name: /OpenRouter/ }).click();
  await page.click('[data-testid="modelo-stage_classifier"]');
  await page.getByRole("option", { name: /Llama 3\.3 70B Instruct/ }).first().click();
  await page.click('[data-testid="salvar-stage_classifier"]');

  await expect(page.getByText(/agora usa|não sabe usar/i).first()).toBeVisible({ timeout: 15_000 });

  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-entender"]');
  const card = page.locator('[data-testid="ponto-stage_classifier"]');
  await expect(card).toContainText("llama-3.3-70b-instruct");
  await expect(page.locator('[data-testid="origem-stage_classifier"]')).toContainText(
    /Escolhido por você/i,
  );
  await page.screenshot({ path: "evidence/provedores/05-troca-valeu.png", fullPage: true });
});

test("F1/F3 — ratchet REFUSES model without tools at the point that creates the lead", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');

  const card = page.locator('[data-testid="ponto-operator_turn"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("needs tools");
  await page.screenshot({ path: "evidence/provedores/06-exige-ferramentas.png", fullPage: true });
});

test("F2 — the executions screen opens and responds 'is everything ok?'", async ({ page }) => {
  await page.goto("/app/ai/runs");
  await page.waitForSelector('[data-testid="execucoes-de-ia"]', { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "AI runs" })).toBeVisible();
  await expect(page.locator('[data-testid="resumo"]')).toBeVisible();
  await expect(page.locator('[data-testid="filtro-erros"]')).toBeVisible();
  await page.screenshot({ path: "evidence/provedores/07-execucoes.png", fullPage: true });
});

test("both screens have a navigation port — via the AI hub", async ({ page }) => {
  await page.goto("/app/ai");
  await expect(page.getByRole("link", { name: /Provedores/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Execuções/ })).toBeVisible();
});

test("published agentless installation: the two main points are EDITABLE", async ({ page }) => {
  const env = carregarEnvLocal();
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const orgId = (creds as CredsE2E & { org_id?: string }).org_id;
  if (!orgId) throw new Error(".e2e-creds.json sem org_id");
  const { data: published, error: errorReading } = await admin
    .from("ai_agents")
    .select("id")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .not("published_version_id", "is", null);
  if (errorReading) throw new Error(`ai_agents: ${errorReading.message}`);
  const archived = ((published ?? []) as Array<{ id: string }>).map((a) => a.id);
  if (archived.length > 0) {
    const { error } = await admin
      .from("ai_agents")
      .update({ archived_at: new Date().toISOString() })
      .in("id", archived);
    if (error) throw new Error(`arquivar publicados: ${error.message}`);
  }
  try {
    const withoutPublished = await page.evaluate(async () => {
      const r = await fetch("/api/v1/ai/providers");
      const j = await r.json();
      const p = (j?.data?.pontos ?? []) as Array<{ id: string; mandadoPeloAgente: boolean }>;
      return {
        agent_turn: p.find((x) => x.id === "agent_turn")?.mandadoPeloAgente,
        operator_turn: p.find((x) => x.id === "operator_turn")?.mandadoPeloAgente,
        total: p.length,
      };
    });
    expect(withoutPublished.total).toBeGreaterThan(20);
    expect(withoutPublished.agent_turn, "agent_turn continua travado sem agente publicado").toBe(false);
    expect(withoutPublished.operator_turn, "operator_turn continua travado sem agente publicado").toBe(false);

    await page.goto("/app/ai/providers");
    await page.waitForSelector('[data-testid="painel-de-provedores"]');
    await page.click('[data-testid="avancado-atender"]');
    await expect(page.locator('[data-testid="provider-agent_turn"]')).toBeVisible();
    await page.screenshot({ path: "evidence/provedores/08-sem-agente-publicado-destravado.png", fullPage: true });
  } finally {
    if (archived.length > 0) {
      const { error } = await admin.from("ai_agents").update({ archived_at: null }).in("id", archived);
      if (error) throw new Error(`devolver os publicados: ${error.message}`);
    }
  }
});

test("the follow-up has its own model — it is in 'Serve the customer', accept the choice and the choice SAVES", async ({ page }) => {
  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');

  const card = page.locator('[data-testid="ponto-followup_turn"]');
  await expect(card).toBeVisible();
  await expect(page.locator('[data-testid="papel-atender"]')).toContainText("Write the follow-up");
  await expect(card).toContainText("needs tools");
  await expect(card).toContainText("If it fails:");
  await page.screenshot({ path: "evidence/modelo-do-follow-up/01-ponto-no-painel.png", fullPage: true });

  await page.click('[data-testid="provider-followup_turn"]');
  await page.getByRole("option", { name: /Anthropic/ }).first().click();
  await page.click('[data-testid="modelo-followup_turn"]');
  await page.getByRole("option", { name: /Claude Haiku 4\.5/ }).first().click();
  await page.click('[data-testid="salvar-followup_turn"]');
  await expect(page.getByText(/agora usa|não enxerga|não conseguimos verificar/i).first()).toBeVisible({
    timeout: 15_000,
  });

  await page.goto("/app/ai/providers");
  await page.waitForSelector('[data-testid="painel-de-provedores"]');
  await page.click('[data-testid="avancado-atender"]');
  const recorded = page.locator('[data-testid="ponto-followup_turn"]');
  await expect(recorded).toContainText("claude-haiku-4-5");
  await expect(page.locator('[data-testid="origem-followup_turn"]')).toContainText(/Escolhido por você/i);
  await expect(page.locator('[data-testid="origem-agent_turn"]')).not.toContainText(/Escolhido por você/i);
  await recorded.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "evidence/modelo-do-follow-up/02-escolha-gravada.png", fullPage: true });
  await recorded.screenshot({ path: "evidence/modelo-do-follow-up/03-cartao-do-follow-up.png" });
});
