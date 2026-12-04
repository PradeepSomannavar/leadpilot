import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

import {
  abrirOCartao,
  clicarEEsperarAMudanca,
  credsDoJev,
  drenar,
  escoarAFila,
  limparOJev,
  mandarMensagemDoCliente,
} from "./helpers/jev";
import { lerCreds, loginComoAdmin, type CredsE2E } from "./helpers/login-admin";

const BASE_OF_JEV = process.env.JEV_API_BASE_URL ?? "";
const KEY_OF_DOUBLE = "apikey_e2e_duble_do_jev_0123456789abcdef";
const FILE_OF_CALLS = path.join(os.tmpdir(), `duble-jev-pedidos-${process.pid}.json`);
const RESPONSES_OF_JEV = {
  humano: { type: "noul", noul: 0.97 },
  opt_out: { type: "noul", noul: 0.02 },
};

const base = String(Date.now()).slice(-5);
const CUSTOMER_THAT_TO = `${base}1`;
const CUSTOMER_THAT_ASK_PERSON = `${base}2`;
const CUSTOMER_IN_PAZ = `${base}3`;
const CUSTOMER_NOTICED = `${base}4`;
const CUSTOMER_OF_ATTENDANT = `${base}5`;
const CUSTOMER_THAT_EXITS = `${base}6`;
const PHRASE_NATURAL = `Quero falar com alguém de verdade aí, não com robô (${CUSTOMER_THAT_ASK_PERSON})`;
const PHRASE_IN_PAZ = `Me deixa em paz (${CUSTOMER_IN_PAZ})`;
const PHRASE_WARNED = `Chama alguém de verdade pra mim, por favor, não quero robô (${CUSTOMER_NOTICED})`;
const PHRASE_OF_ATTENDANT = `Quero falar com um atendente (${CUSTOMER_OF_ATTENDANT})`;
const PHRASE_THAT_EXITS = `Por favor, apaguem meu telefone do cadastro de vocês (${CUSTOMER_THAT_EXITS})`;
const TITULO_OF_NOTICE = "A client seems to be asking to talk to a person";
const TITULO_OF_NOTICE_OF_STOP = "A client seems to be asking to stop receiving messages";
const RESPONSES_BY_TRECHO = {
  [PHRASE_THAT_EXITS]: { humano: { type: "noul", noul: 0.02 }, opt_out: { type: "noul", noul: 0.97 } },
};

const { url, serviceRole } = credenciaisSupabaseDeTeste();
const admin = createClient(url, serviceRole, { auth: { persistSession: false } });

interface Call {
  metodo: string;
  caminho: string;
  corpo: { state?: unknown; questions?: Record<string, { type?: string }> } | null;
}

let double: ChildProcess | null = null;
let creds: CredsE2E;
let orgId = "";
const semeado = { agente: randomUUID(), versao: randomUUID(), iaDeSempre: "" };

function callsToJev(): Call[] {
  if (!fs.existsSync(FILE_OF_CALLS)) return [];
  return (JSON.parse(fs.readFileSync(FILE_OF_CALLS, "utf8")) as Call[]).filter(
    (c) => c.metodo === "POST" && c.caminho === "/v1/systemone",
  );
}

function questionsAbout(trecho: string): string[][] {
  return callsToJev()
    .filter((c) => String(c.corpo?.state ?? "").includes(trecho))
    .map((c) => Object.keys(c.corpo?.questions ?? {}));
}

const ofOrders = (trecho: string) => questionsAbout(trecho).filter((q) => !q.includes("clima"));

async function ok<T>(p: PromiseLike<{ error: { message: string } | null; data?: T }>, that: string): Promise<void> {
  const { error } = await p;
  if (error) throw new Error(`${that}: ${error.message}`);
}

async function publishOneAgentInNumber(session: string): Promise<void> {
  const { data: date, error } = await admin
    .from("channel_sessions")
    .select("id")
    .eq("organization_id", orgId)
    .eq("waha_session_name", session)
    .single();
  if (error) throw new Error(`achar o número da entrada: ${error.message}`);
  const number = (date as { id: string }).id;
  await ok(
    admin.from("ai_agents").insert({
      id: semeado.agente,
      organization_id: orgId,
      name: `Atende os pedidos ${base}`,
      system_prompt: "você atende",
      kind: "mcp_agent",
      priority: 1000,
    } as never),
    "semear o agente",
  );
  await ok(
    admin.from("ai_agent_versions").insert({
      id: semeado.versao,
      organization_id: orgId,
      agent_id: semeado.agente,
      version_number: 1,
      system_prompt: "você atende",
      provider: "anthropic",
      model: "claude-haiku-4-5",
      channel_session_id: number,
      status: "published",
      published_at: new Date().toISOString(),
    } as never),
    "publicar o agente",
  );
  await ok(
    admin.from("ai_agents").update({ published_version_id: semeado.versao } as never).eq("id", semeado.agente),
    "apontar o agente para a versão publicada",
  );
}

async function cleanOrders(): Promise<void> {
  await ok(
    admin.from("jev_observacoes").delete().eq("organization_id", orgId).in("tarefa", ["humano", "opt_out"]),
    "limpar as observações dos pedidos",
  );
  await ok(
    admin
      .from("agent_inbox_items")
      .delete()
      .eq("organization_id", orgId)
      .in("kind", ["jev_pedido_de_humano", "jev_parar_de_receber"]),
    "limpar os avisos dos pedidos",
  );
}

async function conversationOfMessage(body: string): Promise<string> {
  const { data: date, error } = await admin
    .from("messages")
    .select("conversation_id")
    .eq("organization_id", orgId)
    .eq("body", body)
    .single();
  if (error) throw new Error(`achar a conversa da mensagem: ${error.message}`);
  return (date as { conversation_id: string }).conversation_id;
}

async function waitClimateAbout(page: Page, trecho: string): Promise<void> {
  await expect(async () => {
    await drenar(page);
    expect(
      questionsAbout(trecho).filter((q) => q.includes("clima")),
      `o dublê ainda não recebeu a pergunta do clima sobre "${trecho}"`,
    ).not.toEqual([]);
  }).toPass({ timeout: 90_000, intervals: [2_000, 3_000, 5_000] });
}

async function waitQuestionAbout(page: Page, trecho: string): Promise<void> {
  await expect(async () => {
    await drenar(page);
    expect(ofOrders(trecho), `o dublê ainda não recebeu a pergunta dos pedidos sobre "${trecho}"`).not.toEqual([]);
  }).toPass({ timeout: 90_000, intervals: [2_000, 3_000, 5_000] });
}

test.describe("Jev — customer orders, on the screen", () => {
  test.describe.configure({ timeout: 480_000 });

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
        DUBLE_JEV_RESPOSTAS: JSON.stringify(RESPONSES_OF_JEV),
        DUBLE_JEV_RESPOSTAS_POR_TRECHO: JSON.stringify(RESPONSES_BY_TRECHO),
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
    creds = lerCreds();
  });

  test.afterAll(async () => {
    double?.kill("SIGTERM");
    fs.rmSync(FILE_OF_CALLS, { force: true });
    if (orgId) {
      if (semeado.iaDeSempre) {
        await ok(admin.from("ai_provider_credentials").delete().eq("id", semeado.iaDeSempre), "apagar a IA de sempre");
      }
      await ok(admin.from("ai_agents").delete().eq("id", semeado.agente), "apagar o agente");
      await cleanOrders();
      await limparOJev(orgId);
    }
  });

  test("[P1] Jev notices a person's request that the rule didn't catch — only where they said no, and without changing the conversation", async ({
    page,
  }) => {
    creds = await loginComoAdmin(page, creds);
    const { orgId: org, sessao: session } = credsDoJev();
    orgId = org;
    await limparOJev(orgId);
    await cleanOrders();
    await publishOneAgentInNumber(session);

    await test.step("the queue drains BEFORE calling: message from another spec does not become a perceived request", async () => {
      await escoarAFila(page);
    });

    await test.step("the stunt key, tested, and Jev connected with the acceptance", async () => {
      const created = await page.request.post("/api/v1/ai/credentials", {
        data: { provider: "typesafe", label: "Jev dos pedidos", api_key: KEY_OF_DOUBLE },
      });
      expect(created.status(), "a chave não foi cadastrada").toBe(201);
      await expect(async () => {
        const r = await page.request.get("/api/v1/ai/jev");
        expect(((await r.json()) as { data: { chave: { validada: boolean } } }).data.chave.validada).toBe(true);
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000] });
      const called = await page.request.patch("/api/v1/ai/jev", { data: { ligado: true, aceite_lgpd: true } });
      expect(called.status(), "o Jev não ligou").toBe(200);
    });

    await test.step("the card: the two new tasks, just observing, and without the decide button", async () => {
      const card = await abrirOCartao(page);
      for (const [id, label] of [
        ["humano", "Detect requests to talk to a person"],
        ["opt_out", "Detect requests to stop receiving messages"],
      ] as const) {
        const row = card.getByTestId(`jev-tarefa-${id}`);
        await expect(row).toHaveAttribute("data-estado", "observando");
        await expect(row).toContainText(label);
        await expect(row).toContainText("Only observes");
        await expect(row).toContainText("New");
        await expect(row.getByRole("button", { name: "Let Jev decide" })).toHaveCount(0);
      }
      await expect(card.getByTestId("jev-percebidos-humano")).toContainText(
        "Nos últimos 30 dias, o Jev ainda não percebeu nenhuma mensagem pedindo para falar com uma pessoa em que a regra de hoje não reconheceu o pedido.",
      );
    });

    await test.step("STOP and the natural phrase arrive via WhatsApp; only the natural one takes the questions", async () => {
      await mandarMensagemDoCliente(page, "PARAR", CUSTOMER_THAT_TO, 1);
      await mandarMensagemDoCliente(page, PHRASE_NATURAL, CUSTOMER_THAT_ASK_PERSON, 1);
      await waitQuestionAbout(page, PHRASE_NATURAL);
      expect(ofOrders(PHRASE_NATURAL).map((q) => q.join())).toContain("humano,opt_out");
      expect(ofOrders(PHRASE_NATURAL).every((q) => q.join() === "humano,opt_out")).toBe(true);
      await escoarAFila(page);
      const aboutStop = callsToJev().filter((c) => String(c.corpo?.state ?? "").trim() === "PARAR");
      expect(
        aboutStop.filter((c) => "opt_out" in (c.corpo?.questions ?? {})),
        "a regra pegou o PARAR: a pergunta de parar de receber não podia sair",
      ).toEqual([]);
    });

    const conversation = await test.step("the card shows 1 message with the perceived request, with the conversation", async () => {
      const { data: date, error } = await admin
        .from("messages")
        .select("conversation_id")
        .eq("organization_id", orgId)
        .eq("body", PHRASE_NATURAL)
        .single();
      expect(error).toBeNull();
      const id = (date as { conversation_id: string }).conversation_id;

      await expect(async () => {
        const card = await abrirOCartao(page);
        await expect(card.getByTestId("jev-percebidos-humano")).toContainText(
          "Nos últimos 30 dias, o Jev percebeu 1 mensagem pedindo para falar com uma pessoa em que a regra de hoje não reconheceu o pedido.",
          { timeout: 3_000 },
        );
      }).toPass({ timeout: 30_000, intervals: [1_000, 2_000, 3_000] });
      const card = page.getByTestId("cartao-do-jev");
      await expect(card.getByTestId("jev-percebidos-conversas-humano").getByRole("link")).toHaveAttribute(
        "href",
        `/app/inbox/${id}`,
      );
      await expect(card.getByTestId("jev-percebidos-opt_out")).toContainText(
        "ainda não percebeu nenhuma mensagem pedindo para parar de receber mensagens",
      );
      await page.screenshot({ path: "evidence/jev/cartao-pedidos-percebidos.png", fullPage: true });
      return id;
    });

    await test.step("Jev didn't change the conversation: he didn't pass, he didn't shut up, he didn't block", async () => {
      const { data: conv, error: convErr } = await admin
        .from("conversations")
        .select("bot_silenced_until, assignee_kind, contact_id")
        .eq("id", conversation)
        .single();
      expect(convErr).toBeNull();
      const c = conv as { bot_silenced_until: string | null; assignee_kind: string | null; contact_id: string };
      expect(c.bot_silenced_until).toBeNull();
      expect(c.assignee_kind).not.toBe("user");
      const { data: contact, error: contactErr } = await admin
        .from("contacts")
        .select("is_blocked, force_human")
        .eq("id", c.contact_id)
        .single();
      expect(contactErr).toBeNull();
      expect(contact).toEqual({ is_blocked: false, force_human: false });
    });

    await test.step("'I want to speak to an attendant': the person rule takes it, and only the question to stop receiving comes out", async () => {
      await mandarMensagemDoCliente(page, PHRASE_OF_ATTENDANT, CUSTOMER_OF_ATTENDANT, 1);
      await waitQuestionAbout(page, PHRASE_OF_ATTENDANT);
      expect(ofOrders(PHRASE_OF_ATTENDANT).every((q) => q.join() === "opt_out"), "a pergunta de pessoa saiu").toBe(true);
    });

    await test.step("'leave me alone': the rule takes the probable — which in turn passes the conversation —, and NO questions from the requests come out", async () => {
      await mandarMensagemDoCliente(page, PHRASE_IN_PAZ, CUSTOMER_IN_PAZ, 1);
      await waitClimateAbout(page, PHRASE_IN_PAZ);
      expect(ofOrders(PHRASE_IN_PAZ), "o Jev foi perguntado sobre um pedido que a regra já passou").toEqual([]);
      const card = await abrirOCartao(page);
      await expect(card.getByTestId("jev-percebidos-humano")).toContainText(
        "percebeu 1 mensagem pedindo para falar com uma pessoa",
      );
    });

    await test.step("Executions shows the call with her name, not raw", async () => {
      await expect(async () => {
        await page.goto("/app/ai/runs?provider=typesafe");
        await expect(page.getByTestId("execucoes-de-ia")).toBeVisible({ timeout: 15_000 });
        await expect(
          page.locator('[data-testid^="execucao-"]', { hasText: "Detect client requests" }).first(),
        ).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
      await expect(page.getByText("jev_pedidos", { exact: true })).toHaveCount(0);
    });

    await test.step("the company's usual AI: a registered and validated conversation key", async () => {
      const created = await page.request.post("/api/v1/ai/credentials", {
        data: {
          provider: "anthropic",
          label: `IA de sempre ${base}`,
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

    await test.step("'Notify team' in person request: dialogue says effect before it takes effect", async () => {
      const card = await abrirOCartao(page);
      await expect(card).toHaveAttribute("data-estado", "observando");
      const row = card.getByTestId("jev-tarefa-humano");
      await expect(row.getByRole("button", { name: "Let Jev decide" })).toHaveCount(0);
      await row.getByRole("button", { name: "Notify the team" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toHaveAttribute("data-tarefa", "humano");
      await expect(dialog).toContainText("Notify the team?");
      await expect(dialog).toContainText("abre um aviso na Central para alguém da equipe decidir. Ele nunca passa a conversa sozinho.");
      await clicarEEsperarAMudanca(page, dialog.getByRole("button", { name: "Notify the team" }));
      await expect(page.getByTestId("jev-tarefa-humano")).toHaveAttribute("data-estado", "decidindo", { timeout: 15_000 });
      await expect(page.getByTestId("jev-tarefa-humano")).toContainText("Notifies the team");
      const cardLocal = page.getByTestId("cartao-do-jev");
      await expect(cardLocal).toHaveAttribute("data-estado", "observando");
      await expect(cardLocal).toContainText(
        "Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.",
      );
      await expect(cardLocal).not.toContainText("Decides partly");
      await expect(cardLocal).not.toContainText("Deciding");
      await expect(page.getByTestId("jev-tarefa-opt_out")).toHaveAttribute("data-estado", "observando");
    });

    await test.step("another customer's natural phrase opens ONE notice in Central, which leads to the conversation", async () => {
      await mandarMensagemDoCliente(page, PHRASE_WARNED, CUSTOMER_NOTICED, 1);
      await waitQuestionAbout(page, PHRASE_WARNED);
      const warned = await conversationOfMessage(PHRASE_WARNED);

      const item = page.getByTestId("inbox-item").filter({ hasText: TITULO_OF_NOTICE });
      await expect(async () => {
        await page.goto("/app/ai/inbox");
        await expect(item).toHaveCount(1, { timeout: 5_000 });
      }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
      await expect(item).toContainText("Request to talk to a person, detected by Jev");
      await expect(item).toContainText("o Jev não passa a conversa sozinho");
      await expect(item).not.toContainText("segue com o assistente");
      await expect(item).not.toContainText("robô");
      await expect(item.getByRole("link", { name: "Open the conversation" })).toHaveAttribute("href", `/app/inbox/${warned}`);
      await page.screenshot({ path: "evidence/jev/central-aviso-do-pedido.png", fullPage: true });
    });

    await test.step("the warned conversation continues as the observed one: without owner, without silence, without blocking", async () => {
      const warned = await conversationOfMessage(PHRASE_WARNED);
      const { data: date, error } = await admin
        .from("conversations")
        .select("id, status, assigned_to_user_id, assignee_kind, bot_silenced_until, contact_id")
        .in("id", [warned, conversation]);
      expect(error).toBeNull();
      type Conversation = {
        id: string;
        status: string;
        assigned_to_user_id: string | null;
        assignee_kind: string | null;
        bot_silenced_until: string | null;
        contact_id: string;
      };
      const rows = (date ?? []) as Conversation[];
      const a = rows.find((c) => c.id === warned)!;
      const o = rows.find((c) => c.id === conversation)!;
      expect(a.assigned_to_user_id).toBeNull();
      expect(a.assignee_kind).not.toBe("user");
      expect(a.bot_silenced_until).toBeNull();
      expect(a.status).toBe(o.status);
      const { data: contact, error: contactErr } = await admin
        .from("contacts")
        .select("is_blocked, force_human")
        .eq("id", a.contact_id)
        .single();
      expect(contactErr).toBeNull();
      expect(contact).toEqual({ is_blocked: false, force_human: false });
      const { data: notices, error: noticesErr } = await admin
        .from("agent_inbox_items")
        .select("kind, status")
        .eq("organization_id", orgId)
        .eq("ref_id", warned);
      expect(noticesErr).toBeNull();
      expect(notices).toEqual([{ kind: "jev_pedido_de_humano", status: "open" }]);
    });

    await test.step("'Notify team' on request to stop receiving: dialog says Jev never blocks", async () => {
      const card = await abrirOCartao(page);
      const row = card.getByTestId("jev-tarefa-opt_out");
      await row.getByRole("button", { name: "Notify the team" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toHaveAttribute("data-tarefa", "opt_out");
      await expect(dialog).toContainText(
        "Quem bloqueia o contato é só a regra de hoje, quando o próprio cliente manda PARAR: o Jev nunca bloqueia ninguém.",
      );
      await clicarEEsperarAMudanca(page, dialog.getByRole("button", { name: "Notify the team" }));
      await expect(page.getByTestId("jev-tarefa-opt_out")).toHaveAttribute("data-estado", "decidindo", { timeout: 15_000 });
      await expect(page.getByTestId("cartao-do-jev")).toHaveAttribute("data-estado", "observando");
    });

    const whoExits = await test.step("the natural request to leave opens ONE notice in Central, with what the team can do", async () => {
      await mandarMensagemDoCliente(page, PHRASE_THAT_EXITS, CUSTOMER_THAT_EXITS, 1);
      await waitQuestionAbout(page, PHRASE_THAT_EXITS);
      expect(ofOrders(PHRASE_THAT_EXITS).every((q) => q.join() === "humano,opt_out")).toBe(true);
      const id = await conversationOfMessage(PHRASE_THAT_EXITS);

      const item = page.getByTestId("inbox-item").filter({ hasText: TITULO_OF_NOTICE_OF_STOP });
      await expect(async () => {
        await page.goto("/app/ai/inbox");
        await expect(item).toHaveCount(1, { timeout: 5_000 });
      }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
      await expect(item).toContainText("Request to stop receiving messages, detected by Jev");
      await expect(item).toContainText(
        "Se o cliente quer mesmo parar de receber mensagens, assuma o atendimento para o assistente parar de responder e peça que ele responda PARAR — é assim que o contato fica bloqueado. O Jev nunca bloqueia ninguém.",
      );
      await expect(item).not.toContainText("cadastro");
      await expect(item.getByRole("link", { name: "Open the conversation" })).toHaveAttribute("href", `/app/inbox/${id}`);
      await page.screenshot({ path: "evidence/jev/central-aviso-de-parar-de-receber.png", fullPage: true });

      const { data: notices, error: noticesErr } = await admin
        .from("agent_inbox_items")
        .select("kind, status")
        .eq("organization_id", orgId)
        .eq("ref_id", id);
      expect(noticesErr).toBeNull();
      expect(notices).toEqual([{ kind: "jev_parar_de_receber", status: "open" }]);
      const { data: conv } = await admin.from("conversations").select("contact_id").eq("id", id).single();
      const { data: contact } = await admin
        .from("contacts")
        .select("is_blocked")
        .eq("id", (conv as { contact_id: string }).contact_id)
        .single();
      expect(contact).toEqual({ is_blocked: false });
      return id;
    });

    await test.step("the card counts per message, in singular and plural", async () => {
      const card = await abrirOCartao(page);
      await expect(card.getByTestId("jev-percebidos-opt_out")).toContainText(
        "Nos últimos 30 dias, o Jev percebeu 1 mensagem pedindo para parar de receber mensagens em que a regra de hoje não reconheceu o pedido.",
      );
      await expect(card.getByTestId("jev-percebidos-humano")).toContainText(
        "Nos últimos 30 dias, o Jev percebeu 2 mensagens pedindo para falar com uma pessoa em que a regra de hoje não reconheceu o pedido.",
      );
      await page.screenshot({ path: "evidence/jev/cartao-mensagens-percebidas.png", fullPage: true });
    });

    await test.step("taking over the conversation on the screen DOES NOT close the warning to stop receiving — STOP is missing", async () => {
      await page.goto("/app/ai/inbox");
      const item = page.getByTestId("inbox-item").filter({ hasText: TITULO_OF_NOTICE_OF_STOP });
      await item.getByRole("link", { name: "Open the conversation" }).click();
      await expect(page).toHaveURL(new RegExp(`/app/inbox(/|\\?id=)${whoExits}`), { timeout: 30_000 });
      await page.getByRole("button", { name: "Take over", exact: true }).click();
      await expect(page.getByRole("button", { name: "Release", exact: true })).toBeVisible({ timeout: 30_000 });
      const { data: conv } = await admin.from("conversations").select("assigned_to_user_id").eq("id", whoExits).single();
      expect((conv as { assigned_to_user_id: string | null }).assigned_to_user_id).not.toBeNull();

      await page.goto("/app/ai/inbox");
      await expect(page.getByTestId("inbox-item").filter({ hasText: TITULO_OF_NOTICE_OF_STOP })).toHaveCount(1, {
        timeout: 15_000,
      });
      const { data: notices } = await admin
        .from("agent_inbox_items")
        .select("kind, status")
        .eq("organization_id", orgId)
        .eq("ref_id", whoExits);
      expect(notices).toEqual([{ kind: "jev_parar_de_receber", status: "open" }]);
      await page.screenshot({ path: "evidence/jev/central-parar-segue-depois-de-assumir.png", fullPage: true });
    });
  });
});
