import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, test, expect, type Page, type Locator } from "./helpers/test";
import { carregarEnvLocal, credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { resultadoParaRecibo } from "../../lib/automation/resultado-para-recibo";
import { slugDeFunil } from "../../lib/pipelines/pipeline-editing";

// Segue o dev server do harness (playwright.config webServer) — nunca hardcodar
// porta: o config usa E2E_PORT (default 3001).
const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  const needsBase = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager || !c.users?.agent;
  };
  if (needsBase()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

function loadInternalSecret(): string {
  const envDeTeste = carregarEnvLocal();
  const match = [null, envDeTeste.INTERNAL_SECRET];
  const secret = match?.[1]?.trim();
  if (!secret) throw new Error("INTERNAL_SECRET não encontrado em .env.local");
  return secret;
}

const creds = loadCreds();
const ts = Date.now();
const SOURCE_NAME = `E2E Landing ${ts}`;
const RULE_NAME = `E2E Automação ${ts}`;
const LEAD_NAME = `Ana E2E ${ts}`;
const TAG = "e2e-tag";

// Card do design system (Card/CardHeader) — mesmas classes em toda a app.
// Sobe do texto (título) até o container do card pra escopar asserções vizinhas.
function cardOf(locator: Locator): Locator {
  return locator.locator(
    "xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' border-border ')][1]",
  );
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function selectFirstOption(page: Page, combobox: Locator): Promise<void> {
  await combobox.click();
  await page.getByRole("option").first().click();
}

async function expectToast(page: Page, text: string): Promise<void> {
  await expect(page.getByText(text)).toBeVisible({ timeout: 15_000 });
}

test.describe("webhooks & automações — fluxo completo", () => {
  test.setTimeout(180_000);
  test.use({ actionTimeout: 10_000 });

  test.beforeAll(() => {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-numero-conectado.ts"], { stdio: "inherit" });
  });

  test("cria fonte, cria automação, dispara lead real, confere atividade e kanban; agent sem acesso", async ({
    page,
    request,
    browser,
  }) => {
    let sourceId: string | undefined;
    let ruleCreated = false;
    let pipelineId: string | undefined;

    try {
      // --- Step 1: login como manager; sidebar mostra "Webhooks" ---
      await login(page, creds.users.manager!.email);
      await expect(page.getByRole("link", { name: "Webhooks" })).toBeVisible();
      await page.getByRole("link", { name: "Webhooks" }).click();
      await page.waitForURL(/\/app\/webhooks/);

      // --- Step 2: aba "Receber dados" — criar fonte ---
      await expect(page.getByRole("tab", { name: "Receive data" })).toHaveAttribute(
        "data-state",
        "active",
      );
      await page.getByRole("button", { name: /Nova fonte|Criar primeira fonte/ }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.locator("#src-name").fill(SOURCE_NAME);

      const dialog = page.getByRole("dialog");
      await selectFirstOption(page, dialog.getByRole("combobox").nth(0));
      await selectFirstOption(page, dialog.getByRole("combobox").nth(1));

      const [createRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/webhook-sources") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create source" }).click(),
      ]);
      expect(createRes.ok()).toBeTruthy();
      const createBody = (await createRes.json()) as {
        data: { id: string; path_token: string; default_pipeline_id: string };
      };
      sourceId = createBody.data.id;
      pipelineId = createBody.data.default_pipeline_id;
      const pathToken = createBody.data.path_token;
      const sourceUrl = `${APP_URL}/api/v1/webhooks/in/${pathToken}`;

      await expectToast(page, "Source created. Now just connect your site.");

      // --- Step 3: sheet da fonte abre sozinho; URL visível + lead de teste ---
      const sheet = page.getByRole("dialog").filter({ hasText: SOURCE_NAME });
      await expect(sheet.locator("code", { hasText: "/api/v1/webhooks/in/" }).first()).toBeVisible();
      await sheet.getByRole("button", { name: "Send test lead" }).click();
      await expectToast(page, "It worked! A test lead entered your pipeline.");
      await page.keyboard.press("Escape");

      // --- Step 4: aba Automações — criar regra + ligar ---
      await page.getByRole("tab", { name: "Automations" }).click();
      await page.getByRole("button", { name: /Nova automação|Criar primeira automação/ }).click();
      const ruleSheet = page.getByRole("dialog");
      await expect(ruleSheet).toBeVisible();
      await ruleSheet.locator("#rule-name").fill(RULE_NAME);

      await ruleSheet.getByRole("combobox").first().click();
      await page
        .getByRole("option", { name: "When a new contact comes in (webhook)" })
        .click();

      await ruleSheet.getByRole("combobox").filter({ hasText: "Add action" }).click();
      await page.getByRole("option", { name: "Add tag" }).click();
      await page.getByPlaceholder("welcome, new-lead").fill(TAG);

      await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes("/api/v1/automation-rules") && r.request().method() === "POST",
        ),
        page.getByRole("button", { name: "Create automation" }).click(),
      ]);
      ruleCreated = true;
      await expectToast(page, "Automation created — turn it on when you're ready.");

      const ruleTitle = page.getByText(RULE_NAME, { exact: true });
      const ruleCard = cardOf(ruleTitle);
      await expect(ruleCard.getByText("Paused")).toBeVisible();

      await page.getByRole("switch", { name: `Ligar ${RULE_NAME}` }).click();
      await expectToast(page, "Automation turned on.");
      await expect(ruleCard.getByText("Active")).toBeVisible();

      // --- Step 5: dispara lead real direto na URL da fonte ---
      const directRes = await request.post(sourceUrl, {
        data: { nome: LEAD_NAME, telefone: "11987654321" },
      });
      expect(directRes.status()).toBe(200);
      const directBody = (await directRes.json()) as { data: { lead_id: string } };
      expect(directBody.data.lead_id).toBeTruthy();

      const internalSecret = loadInternalSecret();
      const TETO_DE_TICKS = 40; // trava de segurança: 40 × 50 = 2000 eventos
      let ticks = 0;
      let ultimoResumo: { scanned?: number; retried?: number; failed?: number } = {};
      for (; ticks < TETO_DE_TICKS; ticks++) {
        const drainRes = await request.post(`${APP_URL}/api/v1/cron/event-log-drain`, {
          headers: { Authorization: `Bearer ${internalSecret}` },
          timeout: 60_000,
        });
        expect(drainRes.ok()).toBeTruthy();
        const resumo = (await drainRes.json()) as {
          data?: { scanned?: number; retried?: number; failed?: number };
        };
        ultimoResumo = resumo.data ?? {};
        await page.waitForTimeout(700);
        if ((resumo.data?.scanned ?? 0) === 0) break;
      }
      expect(
        ticks,
        `a fila não esvaziou em ${TETO_DE_TICKS} ticks (${TETO_DE_TICKS * 50} eventos). ` +
          `Último tick: scanned=${ultimoResumo.scanned ?? "?"}, ` +
          `retried=${ultimoResumo.retried ?? "?"}, failed=${ultimoResumo.failed ?? "?"}. ` +
          "Acúmulo grande demais para ser ruído desta spec — ou há evento que falha e reenfileira em laço.",
      ).toBeLessThan(TETO_DE_TICKS);

      console.info(
        `[QA] fila do event_log drenou em ${ticks} tick(s) de ${TETO_DE_TICKS} ` +
          `(último: scanned=${ultimoResumo.scanned ?? "?"}, ` +
          `retried=${ultimoResumo.retried ?? "?"}, failed=${ultimoResumo.failed ?? "?"})`,
      );

      await page.getByRole("tab", { name: "Activity" }).click();
      const runTitle = page.getByText(RULE_NAME, { exact: true }).first();
      const runCard = cardOf(runTitle);
      let found = false;
      let diagnostico = "nenhuma tentativa registrada";
      for (let attempt = 0; attempt < 12; attempt++) {
        const cards = await runCard.count();
        if (cards > 0 && (await runCard.getByText("Success").count()) > 0) {
          found = true;
          break;
        }
        diagnostico =
          cards === 0
            ? `tentativa ${attempt + 1}: NENHUM card com o nome da regra na aba Atividade`
            : `tentativa ${attempt + 1}: card existe, e o texto dele é ${JSON.stringify(
                (await runCard.first().innerText()).replace(/\s+/g, " ").trim().slice(0, 240),
              )}`;
        await page.getByRole("button", { name: "Refresh" }).click();
        await page.waitForTimeout(1000);
      }
      expect(
        found,
        `run da automação não apareceu com status Sucesso na aba Atividade. ${diagnostico}`,
      ).toBe(true);
      await expect(runCard.getByText("Success")).toBeVisible();

      // --- Step 8: /app/pipelines/{pipelineId} mostra o card com a tag ---
      await page.goto(`${APP_URL}/app/pipelines/${pipelineId}`);
      const leadHeading = page.getByRole("heading", { name: LEAD_NAME });
      await expect(leadHeading).toBeVisible({ timeout: 15_000 });
      const leadCard = leadHeading.locator(
        "xpath=ancestor::div[@role='group'][1]",
      );
      await expect(leadCard).toHaveAttribute("title", new RegExp(`Tags:.*${TAG}`));

      // --- Step 9: AGENT não vê "Webhooks" e é redirecionado ---
      const agentContext = await browser.newContext();
      agentContext.on("page", esperarARevelacaoNasCargas);
      const agentPage = await agentContext.newPage();
      try {
        await login(agentPage, creds.users.agent!.email);
        await expect(agentPage.getByRole("link", { name: "Webhooks" })).toHaveCount(0);
        await agentPage.goto(`${APP_URL}/app/webhooks`);
        await agentPage.waitForURL(/\/app\/inbox/);
        expect(agentPage.url()).toMatch(/\/app\/inbox/);
      } finally {
        await agentContext.close();
      }
    } finally {
      try {
        if (ruleCreated) {
          await page.goto(`${APP_URL}/app/webhooks`);
          await page.getByRole("tab", { name: "Automations" }).click();
          const ruleTitle = page.getByText(RULE_NAME, { exact: true });
          const ruleVisible = await ruleTitle
            .waitFor({ state: "visible", timeout: 10_000 })
            .then(() => true)
            .catch(() => false);
          if (ruleVisible) {
            await cardOf(ruleTitle).getByRole("button", { name: "Delete automation" }).click();
            await page.getByRole("button", { name: "Delete", exact: true }).click();
            await expectToast(page, "Automation deleted.");
          }
        }
        if (sourceId) {
          await page.getByRole("tab", { name: "Receive data" }).click();
          const sourceTitle = page.getByText(SOURCE_NAME, { exact: true });
          const sourceVisible = await sourceTitle
            .waitFor({ state: "visible", timeout: 10_000 })
            .then(() => true)
            .catch(() => false);
          if (sourceVisible) {
            await cardOf(sourceTitle).click();
            await page.getByRole("button", { name: "Delete source" }).click();
            await page.getByRole("button", { name: "Delete", exact: true }).click();
            await expectToast(page, "Source deleted.");
          }
        }
      } catch (cleanupErr) {
        console.error("[cleanup] falhou (não mascara o erro do teste):", cleanupErr);
      }
    }
  });
});

/** Receitas reais de banco/API/worker; só a falha técnica dos leitores é fixture.
 * Bearers e payload pessoal sintético ficam fora de trace/vídeo/capturas. */
const testSemGravacao = test.extend({ trace: "off", video: "off" });
testSemGravacao.describe("#3267 — uma vez por contato e o mesmo recibo nos dois leitores", () => {
  testSemGravacao.use({ actionTimeout: 15_000 });
  testSemGravacao.setTimeout(180_000);

  testSemGravacao("persiste a opção, executa uma tarefa por contato e isola o histórico MCP", async ({ page, request }) => {
    const c = credenciaisSupabaseDeTeste();
    const admin = createClient(c.url, c.serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
    const base = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as { org_id: string; users: Record<string, { id: string }> };
    const org = base.org_id, outroOrg = randomUUID(), pipeline = randomUUID(), stage = randomUUID();
    const contatos = [randomUUID(), randomUUID()];
    const nome = `Uma vez ${randomUUID().slice(0, 8)}`, titulo = `Lembrete ${nome}`;
    let regra: string | undefined;
    const tokens: string[] = [];
    const leads: string[] = [];
    const conferir = (r: { error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); };
    // Mesmo formato/hash/scopes do seed canônico; token só em memória, nunca em artefato.
    const emitirToken = async (organizationId: string) => {
      const prefix = `dsk_e2eag_${randomBytes(3).toString("hex")}`;
      const bearer = `${prefix}_${randomBytes(32).toString("base64url")}`;
      const r = await admin.from("api_tokens").insert({ organization_id: organizationId,
        created_by: base.users.manager!.id, name: nome, prefix,
        token_hash: `\\x${createHash("sha256").update(bearer).digest("hex")}`,
        scopes: ["mcp:read", "actor:ai_agent", "role:manager"],
        expires_at: new Date(Date.now() + 3_600_000).toISOString() }).select("id").single();
      conferir(r); tokens.push(r.data!.id); return bearer;
    };
    const lerMcp = async (bearer: string, ruleId?: string) => {
      // fetch de Node: credencial não entra no trace de navegador/Playwright.
      const r = await fetch(`${APP_URL}/api/mcp`, { method: "POST", headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${bearer}`,
      }, body: JSON.stringify({ jsonrpc: "2.0", id: 3267, method: "tools/call",
        params: { name: "crm_list_automation_runs", arguments: { limit: 100, ...(ruleId ? { rule_id: ruleId } : {}) } } }) });
      expect(r.ok).toBe(true);
      const texto = await r.text();
      const linha = texto.split("\n").find((l) => l.startsWith("data:"));
      const body = JSON.parse(linha ? linha.slice(5).trim() : texto);
      expect(body.error).toBeUndefined();
      return body.result as { isError?: boolean; content: Array<{ text: string }> };
    };
    try {
      conferir(await admin.from("organizations").insert({ id: outroOrg, slug: `uma-vez-${outroOrg}`, legal_name: "Empresa sintética B", display_name: "Empresa sintética B" }));
      conferir(await admin.from("crm_pipelines").insert({ id: pipeline, organization_id: org, name: nome, slug: slugDeFunil(nome) }));
      conferir(await admin.from("crm_stages").insert({ id: stage, organization_id: org, pipeline_id: pipeline, name: "Income", slug: "entrada", position: 1 }));
      conferir(await admin.from("contacts").insert(contatos.map((id, i) => ({ id, organization_id: org, name: `Contato sintético ${i}` }))));
      await login(page, creds.users.manager!.email);
      const criada = await page.request.post(`${APP_URL}/api/v1/automation-rules`, { data: {
        name: nome, trigger_event: "lead.created", trigger_config: {},
        conditions: [{ field: "lead.pipeline_id", op: "eq", value: pipeline }],
        actions: [{ type: "create_task", config: { titulo, vence_em_dias: 1, prioridade: "medium", atribuir_a: { usuario_id: base.users.manager!.id } } }],
      } });
      expect(criada.ok()).toBe(true); regra = (await criada.json()).data.id;
      await page.goto(`${APP_URL}/app/webhooks`);
      await page.getByRole("tab", { name: "Automations", exact: true }).click();
      const card = cardOf(page.getByText(nome, { exact: true }));
      await card.getByRole("button", { name: "Edit automation" }).click();
      const editor = page.getByRole("dialog");
      const opcao = editor.getByRole("checkbox", { name: "Run at most once per contact" });
      await expect(opcao).not.toBeChecked();
      await opcao.check();
      await Promise.all([page.waitForResponse((r) => r.url().endsWith(`/automation-rules/${regra}`) && r.request().method() === "PATCH"),
        editor.getByRole("button", { name: "Save changes" }).click()]);
      await expect(editor).not.toBeVisible();
      // O switch marca antes da rede: só a resposta confirma a persistência.
      const ativacao = page.waitForResponse((r) =>
        new URL(r.url()).pathname === `/api/v1/automation-rules/${regra}` &&
        r.request().method() === "PATCH" && r.request().postDataJSON()?.is_active === true);
      await card.getByRole("switch", { name: `Ligar ${nome}` }).click();
      const respostaAtivacao = await ativacao;
      expect(respostaAtivacao.status()).toBe(200);
      expect(await respostaAtivacao.json()).toMatchObject({ data: { is_active: true } });
      await expect(card.getByRole("switch")).toBeChecked();
      const salva = await admin.from("automation_rules").select("trigger_config,is_active").eq("id", regra!).single();
      conferir(salva); expect(salva.data).toMatchObject({ trigger_config: { uma_vez_por_contato: true }, is_active: true });
      // Dois leads distintos do MESMO contato: duas emissões reais de lead.created.
      const criarLead = async (contactId: string) => {
        const r = await page.request.post(`${APP_URL}/api/v1/leads`, { data: { pipeline_id: pipeline, stage_id: stage,
          contact_id: contactId, title: `${nome} ${randomUUID().slice(0, 8)}` } });
        expect(r.ok()).toBe(true); leads.push((await r.json()).data.id);
      };
      await Promise.all([criarLead(contatos[0]!), criarLead(contatos[0]!)]);
      const drenar = async () => {
        const r = await request.post(`${APP_URL}/api/v1/cron/event-log-drain`, { headers: { Authorization: `Bearer ${loadInternalSecret()}` }, timeout: 60_000 });
        expect(r.ok()).toBe(true);
      };
      await Promise.all([drenar(), drenar()]);
      await expect.poll(async () => {
        const r = await admin.from("automation_rule_runs").select("id").eq("rule_id", regra!).eq("organization_id", org);
        conferir(r); return r.data?.length;
      }, { timeout: 45_000 }).toBe(2);
      const runs = await admin.from("automation_rule_runs").select("id,actions_result,contact_id").eq("rule_id", regra!).eq("organization_id", org);
      conferir(runs);
      expect(runs.data!.every((r) => r.contact_id === contatos[0])).toBe(true);
      const acoes = runs.data!.flatMap((r) => r.actions_result);
      expect(acoes.filter((a: { status: string }) => a.status === "success")).toHaveLength(1);
      expect(acoes.filter((a: { status: string; error?: string }) => a.status === "skipped" && a.error === "uma_vez_por_contato")).toHaveLength(1);
      const tarefas = () => admin.from("crm_tasks").select("id").eq("organization_id", org).eq("title", titulo);
      expect((await tarefas()).data).toHaveLength(1);
      await criarLead(contatos[1]!); await drenar();
      await expect.poll(async () => (await tarefas()).data?.length, { timeout: 45_000 }).toBe(2);

      // Fixture declarada: o serializador real recebe erro pessoal sintético;
      // os leitores reais recebem APENAS o recibo técnico persistido.
      const pessoal = "Pessoa sintética recibo3267@example.test +5511999032670";
      const recibo = resultadoParaRecibo({ type: "call_webhook", status: "failed", error: pessoal,
        detail: { error_code: "ECONNRESET", error_type: "TypeError", error: pessoal } });
      const fixture = await admin.from("automation_rule_runs").insert({ organization_id: org, rule_id: regra!, status: "failed", actions_result: [recibo] }).select("id").single();
      conferir(fixture);
      const tokenA = await emitirToken(org), tokenB = await emitirToken(outroOrg);
      const leitura = await lerMcp(tokenA, regra);
      expect(leitura.isError).not.toBe(true);
      const execucoes = JSON.parse(leitura.content[0]!.text).execucoes as Array<{ id: string; falhas: unknown }>;
      expect(execucoes).toEqual(expect.arrayContaining(runs.data!.map((r) => expect.objectContaining({ id: r.id }))));
      expect(execucoes.find((r) => r.id === fixture.data!.id)?.falhas).toEqual([{ acao: "call_webhook", erro: "ECONNRESET" }]);
      expect(JSON.stringify(leitura)).not.toContain(pessoal);
      const listaB = await lerMcp(tokenB);
      expect(listaB.isError).not.toBe(true);
      expect(JSON.parse(listaB.content[0]!.text).execucoes).toEqual([]);
      expect((await lerMcp(tokenB, regra)).isError).toBe(true);
      await page.getByRole("tab", { name: "Activity", exact: true }).click();
      await expect(page.getByText("Detalhe técnico: TypeError · ECONNRESET", { exact: false })).toBeVisible();
      await expect(page.getByText(/este contato já passou por ela/)).toBeVisible();
      await expect(page.locator("body")).not.toContainText(pessoal);
      fs.mkdirSync(path.join("evidence", "automacoes-3267-01a178b3"), { recursive: true });
      await page.screenshot({ path: path.join("evidence", "automacoes-3267-01a178b3", "atividade-e-causa-tecnica.png") });
    } finally {
      if (regra) await admin.from("automation_rules").delete().eq("organization_id", org).eq("id", regra);
      await admin.from("crm_tasks").delete().eq("organization_id", org).eq("title", titulo);
      if (leads.length) await admin.from("crm_leads").delete().eq("organization_id", org).in("id", leads);
      await admin.from("contacts").delete().eq("organization_id", org).in("id", contatos);
      await admin.from("crm_stages").delete().eq("organization_id", org).eq("pipeline_id", pipeline);
      await admin.from("crm_pipelines").delete().eq("organization_id", org).eq("id", pipeline);
      if (tokens.length) await admin.from("api_tokens").delete().in("id", tokens);
      await admin.from("organizations").delete().eq("id", outroOrg);
    }
  });
});
