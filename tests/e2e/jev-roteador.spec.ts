import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect, test } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";

import { openCard, jevCredentials, resetJev } from "./helpers/jev";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

const BASE_OF_JEV = process.env.JEV_API_BASE_URL ?? "";
const KEY_OF_DOUBLE = "apikey_e2e_duble_do_jev_0123456789abcdef";
const FILE_OF_CALLS = path.join(os.tmpdir(), `duble-jev-roteador-${process.pid}.json`);
const suffix = String(Date.now()).slice(-6);
const PHRASE = `Meu pedido ${suffix} não chegou, me liga no 11 98765-4321`;
const RESPONSE_OF_JEV = {
  roteador: { type: "choice", choice: "suporte", confidence: 0.9, probabilities: { suporte: 0.92, vendas: 0.05, none: 0.03 } },
};

const { url, serviceRole } = testSupabaseCredentials();
const admin = createClient(url, serviceRole, { auth: { persistSession: false } });

interface Call {
  metodo: string;
  caminho: string;
  corpo: { state?: unknown; questions?: Record<string, { type?: string; criteria?: Record<string, string> }> } | null;
}

let double: ChildProcess | null = null;
let creds: E2eCredentials;
let orgId = "";
const semeado = {
  sessao: randomUUID(),
  roteador: randomUUID(),
  vendas: randomUUID(),
  suporte: randomUUID(),
  iaDeSempre: "",
};

function callsToJev(): Call[] {
  if (!fs.existsSync(FILE_OF_CALLS)) return [];
  return (JSON.parse(fs.readFileSync(FILE_OF_CALLS, "utf8")) as Call[]).filter(
    (c) => c.metodo === "POST" && c.caminho === "/v1/systemone",
  );
}

async function ok<T>(p: PromiseLike<{ error: { message: string } | null; data?: T }>, that: string): Promise<void> {
  const { error } = await p;
  if (error) throw new Error(`${that}: ${error.message}`);
}

async function seedRouter(): Promise<void> {
  await ok(
    admin.from("channel_sessions").insert({
      id: semeado.sessao,
      organization_id: orgId,
      waha_session_name: `e2e-jev-roteador-${suffix}`,
      display_name: "Número do roteador do Jev",
      webhook_secret_encrypted: "\\x00",
    } as never),
    "semear o número",
  );
  for (const [id, name] of [
    [semeado.vendas, `Vendas Jev ${suffix}`],
    [semeado.suporte, `Suporte Jev ${suffix}`],
  ] as const) {
    const version = randomUUID();
    await ok(
      admin.from("ai_agents").insert({ id, organization_id: orgId, name: name, system_prompt: "você atende", kind: "mcp_agent" } as never),
      `semear o agente ${name}`,
    );
    await ok(
      admin.from("ai_agent_versions").insert({
        id: version,
        organization_id: orgId,
        agent_id: id,
        version_number: 1,
        system_prompt: "você atende",
        provider: "anthropic",
        model: "claude-haiku-4-5",
        channel_session_id: semeado.sessao,
        status: "published",
        published_at: new Date().toISOString(),
      } as never),
      `publicar o agente ${name}`,
    );
    await ok(admin.from("ai_agents").update({ published_version_id: version } as never).eq("id", id), `apontar ${name}`);
  }
  await ok(
    admin.from("ai_routers").insert({
      id: semeado.roteador,
      organization_id: orgId,
      name: `Roteador do Jev ${suffix}`,
      channel_session_id: semeado.sessao,
      is_active: true,
      config: { sticky: true, min_confidence: 0.6 },
    } as never),
    "semear o roteador",
  );
  await ok(
    admin.from("ai_router_members").insert([
      {
        organization_id: orgId,
        router_id: semeado.roteador,
        agent_id: semeado.vendas,
        intent_name: "vendas",
        intent_description: "Quer comprar um produto",
        examples: ["quanto custa"],
        position: 0,
      },
      {
        organization_id: orgId,
        router_id: semeado.roteador,
        agent_id: semeado.suporte,
        intent_name: "suporte",
        intent_description: "Tem um problema com um pedido",
        examples: [],
        position: 1,
      },
    ] as never),
    "semear as intenções",
  );
}

async function clearRouter(): Promise<void> {
  if (semeado.iaDeSempre) {
    await ok(
      admin.from("ai_provider_credentials").delete().eq("id", semeado.iaDeSempre),
      "apagar a IA de sempre",
    );
  }
  await ok(admin.from("jev_router_decisions" as "jev_observacoes").delete()
    .eq("organization_id", orgId).eq("router_id", semeado.roteador), "apagar as decisões sintéticas");
  await ok(admin.from("ai_routers").delete().eq("id", semeado.roteador), "apagar o roteador");
  await ok(admin.from("ai_agents").delete().in("id", [semeado.vendas, semeado.suporte]), "apagar os agentes");
  await ok(admin.from("channel_sessions").delete().eq("id", semeado.sessao), "apagar o número");
}

test.describe("Jev on the router — Test classification, via the screen", () => {
  test.describe.configure({ timeout: 180_000 });

  test.beforeAll(async () => {
    let target: URL;
    try {
      target = new URL(BASE_OF_JEV);
    } catch {
      throw new Error("JEV_API_BASE_URL ausente no ambiente do teste. Rode `pnpm e2e:env`.");
    }
    expect(target.hostname, "o Jev da suíte tem de apontar para o dublê local").toBe("127.0.0.1");

    fs.rmSync(FILE_OF_CALLS, { force: true });
    double = spawn(process.execPath, ["scripts/duble-jev-e2e.mjs"], {
      env: {
        ...process.env,
        DUBLE_JEV_PORTA: target.port,
        DUBLE_JEV_HOST: target.hostname,
        DUBLE_JEV_CHAVE: KEY_OF_DOUBLE,
        DUBLE_JEV_ARQUIVO: FILE_OF_CALLS,
        DUBLE_JEV_RESPOSTAS: JSON.stringify(RESPONSE_OF_JEV),
      },
      stdio: "inherit",
    });
    await expect
      .poll(
        async () => {
          try {
            const r = await fetch(`${BASE_OF_JEV}/__duble/saude`);
            return ((await r.json()) as { arquivo?: string }).arquivo ?? null;
          } catch {
            return null;
          }
        },
        { timeout: 15_000, message: "o dublê do Jev não subiu (porta ocupada?)" },
      )
      .toBe(FILE_OF_CALLS);
    creds = readCredentials();
  });

  test.afterAll(async () => {
    double?.kill("SIGTERM");
    fs.rmSync(FILE_OF_CALLS, { force: true });
    if (orgId) {
      await clearRouter();
      await resetJev(orgId);
    }
  });

  test("[P1] the card lists the three tasks, and Test Rank shows Jev's choice next to his AI", async ({
    page,
  }) => {
    creds = await loginAsAdmin(page, creds);
    orgId = jevCredentials().orgId;
    await resetJev(orgId);
    await seedRouter();

    await test.step("the company's usual AI: a registered and validated conversation key", async () => {
      const created = await page.request.post("/api/v1/ai/credentials", {
        data: {
          provider: "anthropic",
          label: `IA de sempre ${suffix}`,
          api_key: "sk-ant-e2e-ia-de-sempre-0000000000000000000000",
        },
      });
      expect(created.status(), "a IA de sempre não foi cadastrada").toBe(201);
      semeado.iaDeSempre = ((await created.json()) as { data: { id: string } }).data.id;
      await expect(async () => {
        const { data: date } = await admin
          .from("ai_provider_credentials")
          .select("validated_at, validation_error")
          .eq("id", semeado.iaDeSempre)
          .single();
        const row = date as { validated_at: string | null; validation_error: string | null } | null;
        expect(row?.validation_error ?? row?.validated_at, "o teste de fundo da chave ainda não terminou").toBeTruthy();
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
      await ok(
        admin
          .from("ai_provider_credentials")
          .update({ validated_at: new Date().toISOString(), validation_error: null } as never)
          .eq("id", semeado.iaDeSempre),
        "marcar a IA de sempre como validada",
      );
    });

    await test.step("the stunt key, tested, and Jev connected with the acceptance", async () => {
      const created = await page.request.post("/api/v1/ai/credentials", {
        data: { provider: "typesafe", label: "Jev do roteador", api_key: KEY_OF_DOUBLE },
      });
      expect(created.status(), "a chave não foi cadastrada").toBe(201);
      await expect(async () => {
        const r = await page.request.get("/api/v1/ai/jev");
        expect(((await r.json()) as { data: { chave: { validada: boolean } } }).data.chave.validada).toBe(true);
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
      const called = await page.request.patch("/api/v1/ai/jev", { data: { ligado: true, aceite_lgpd: true } });
      expect(called.status(), "o Jev não ligou").toBe(200);
    });

    await test.step("the card: three tasks, and the router's new one, just watching (R7)", async () => {
      const card = await openCard(page);
      await expect(card).toHaveAttribute("data-estado", "observando");
      await expect(card.getByTestId("jev-tarefa-clima")).toBeVisible();
      await expect(card.getByTestId("jev-tarefa-manipulacao")).toBeVisible();
      const router = card.getByTestId("jev-tarefa-roteador");
      await expect(router).toHaveAttribute("data-estado", "observando");
      await expect(router).toContainText("Choose which agent handles it");
      await expect(router).toContainText("Only observes");
      await expect(router).toContainText("New");
      await expect(card.getByTestId("jev-nova-roteador")).toContainText("nada muda para o cliente");
      await expect(card.getByTestId("jev-sem-roteador-roteador")).toHaveCount(0);
      await page.screenshot({ path: "evidence/jev/cartao-tres-tarefas.png", fullPage: true });
    });

    await test.step("Test ranking: your AI and Jev, side by side", async () => {
      await page.goto(`/app/ai/routers/${semeado.roteador}`);
      await page.getByPlaceholder("E.g.: hi, I want to know the price of the premium plan").fill(PHRASE);
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().includes(`/api/v1/ai/routers/${semeado.roteador}/test`)),
        page.getByRole("button", { name: "Test classification" }).click(),
      ]);
      expect(response.status(), "o teste do roteador foi recusado").toBe(200);

      const side = page.getByTestId("teste-com-o-jev");
      await expect(side).toBeVisible();
      const ofJev = page.getByTestId("teste-escolha-do-jev");
      await expect(ofJev).toContainText(`Suporte Jev ${suffix}`);
      await expect(ofJev).toContainText("suporte · 92%");
      await expect(page.getByTestId("teste-escolha-da-ia")).toBeVisible();
      await expect(page.getByTestId("teste-quem-decide")).toContainText("só observa");
      await expect(page.getByTestId("teste-agente-que-atenderia")).not.toContainText(`Suporte Jev ${suffix}`);
      await page.screenshot({ path: "evidence/jev/roteador-testar-classificacao.png", fullPage: true });
    });

    await test.step("the stuntman received ONLY the sentence, without the phone, and only the router question", async () => {
      const call = callsToJev().find((c) => String(c.corpo?.state ?? "").includes(`Meu pedido ${suffix}`));
      expect(call, "o Jev não foi perguntado").toBeDefined();
      expect(Object.keys(call!.corpo?.questions ?? {})).toEqual(["roteador"]);
      expect(call!.corpo?.questions?.roteador?.type).toBe("choice");
      expect(Object.keys(call!.corpo?.questions?.roteador?.criteria ?? {})).toEqual(["vendas", "suporte", "none"]);
      expect(String(call!.corpo?.state)).not.toContain("98765-4321");
    });

    await test.step("without recorded observation (R5), but with the cost in Executions (R8)", async () => {
      const { count: observations, error: errorObs } = await admin
        .from("jev_observacoes")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("tarefa", "roteador");
      expect(errorObs).toBeNull();
      expect(observations).toBe(0);
      const { count: costs, error: errorCost } = await admin
        .from("llm_calls")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("provider", "typesafe")
        .eq("purpose", "intent_router")
        .eq("status", "ok");
      expect(errorCost).toBeNull();
      expect(costs).toBeGreaterThanOrEqual(1);
    });

    await test.step("the legacy router starts with four messages and accepts eight on the screen", async () => {
      await page.goto(`/app/ai/routers/${semeado.roteador}`);
      const field = page.getByLabel("Previous messages for routing");
      await expect(field).toHaveValue("4");
      await field.fill("8");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(async () => {
        const r = await page.request.get(`/api/v1/ai/routers/${semeado.roteador}`);
        expect(r.status()).toBe(200);
        const j = await r.json() as { data: { router: { config: { context_message_count: number } } } };
        expect(j.data.router.config.context_message_count).toBe(8);
      }).toPass();
      await page.reload();
      await expect(field).toHaveValue("8");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: test.info().outputPath("jev-roteador-contexto.png"), fullPage: true });
    });

    await test.step("the administrator turns on independent decision and achieves results", async () => {
      const card = await openCard(page);
      await card.getByTestId("jev-tarefa-roteador").getByRole("button", { name: "Let Jev decide" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Let Jev decide" }).click();
      await expect(card.getByTestId("jev-tarefa-roteador")).toHaveAttribute("data-estado", "decidindo");
      await page.getByLabel("How the router queries the AIs").selectOption("sob_demanda");
      await expect(page.getByText("The usual AI is only called if Jev fails or is unsure.")).toBeVisible();
      const reading = await page.request.get("/api/v1/ai/jev");
      expect((await reading.json()).data.config.modo_roteador).toBe("sob_demanda");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: test.info().outputPath("jev-roteador-sob-demanda.png"), fullPage: true });
      await page.goto(`/app/ai/routers/${semeado.roteador}`);
      await page.getByPlaceholder("E.g.: hi, I want to know the price of the premium plan").fill(PHRASE);
      const [preview] = await Promise.all([
        page.waitForResponse((r) => r.url().includes(`/api/v1/ai/routers/${semeado.roteador}/test`)),
        page.getByRole("button", { name: "Test classification" }).click(),
      ]);
      expect(preview.status()).toBe(200);
      expect((await preview.json()).data.ia_consultada).toBe(false);
      await expect(page.getByTestId("teste-agente-que-atenderia")).toContainText(`Suporte Jev ${suffix}`);
      await expect(page.getByTestId("teste-escolha-da-ia")).toContainText("Não foi necessário consultar");
      await expect(page.getByTestId("teste-quem-decide")).toContainText("O Jev decidiu sozinho");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: test.info().outputPath("jev-roteador-contexto.png"), fullPage: true });
      await openCard(page);
      const decisao = randomUUID();
      await ok(admin.from("jev_router_decisions" as "jev_observacoes").insert({
        id: decisao, organization_id: orgId, router_id: semeado.roteador,
        modo: "jev_sob_demanda", context_message_count: 8, origem: "jev",
        intent_jev: "suporte", intent_final: "suporte", agent_id_final: semeado.suporte,
        confianca_final: 0.92, modelo_jev: "jev-1.13.0", tempo_total_ms: 280,
        custo_jev_cents: 0.0016, custo_tradicional_cents: 0, custo_incompleto: false,
      } as never), "semear a decisão de demonstração");
      await page.getByRole("link", { name: "View routing results" }).click();
      await expect(page.getByTestId("resultados-roteamento")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Routing results" })).toBeVisible();
      const caseValue = page.getByTestId(`roteamento-${decisao}`);
      await expect(caseValue).toContainText("suporte");
      await caseValue.getByLabel("Review", { exact: true }).selectOption("correto");
      await expect(async () => {
        const { data: date, error } = await admin.from("jev_router_decisions" as "jev_observacoes")
          .select("revisao").eq("organization_id", orgId).eq("id", decisao).single();
        expect(error).toBeNull();
        expect((date as unknown as { revisao: string }).revisao).toBe("correto");
      }).toPass();
      await expect(caseValue.getByLabel("Review", { exact: true })).toHaveValue("correto");
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: test.info().outputPath("jev-roteador-resultados.png"), fullPage: true });
    });
  });
});
