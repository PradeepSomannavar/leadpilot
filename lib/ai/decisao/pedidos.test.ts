import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { detectHumanHandoffRequest } from "@/lib/agent-engine/agent/human-handoff";
import { lerConfigDoJev } from "@/lib/ai/decisao/config";
import { TAREFA_DO_PEDIDO_PARA_PARAR } from "@/lib/ai/decisao/tarefas";
import { POLITICAS_DE_AVISO } from "@/lib/ai/inbox-destino";
import {
  AVISOS_DA_REGRA,
  AVISOS_DOS_PEDIDOS,
  avisarAEquipe,
  CORTE_DO_PEDIDO,
  observarPedidos,
  pedidosAPerguntar,
  rotuloDoPedido,
  turnoRodaria,
  type AConversaAgora,
  type EntradaDosPedidos,
  type FatosDoTurno,
  type RegraPegou,
} from "@/lib/ai/decisao/pedidos";
import { ehPedidoDeOptOut } from "@/lib/opt-out/deteccao";
import { regraDeHoje as regraDoWorker } from "@/workers/ai-sentiment-worker.pedidos";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const CONSENT = { em: "2026-09-23T12:00:00.000Z", por: ADMIN };
const ENABLED = lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT } });
const RUNNING_TURN: FatosDoTurno = {
  atendimentoExterno: false,
  sessaoTemQuemAtenda: true,
  iaPodeResponder: true,
  contatoBloqueado: false,
  contatoComUmaPessoa: false,
  grupo: false,
};

const currentRule = (text: string): RegraPegou => regraDoWorker([text], []);

const queriedIds = (text: string, config = ENABLED) =>
  pedidosAPerguntar(config, currentRule(text)).map((p) => p.id);

describe("cascade: Jev is asked only where the existing rule said no", () => {
  it("a natural phrase missed by the rule sends both questions", () => {
    const phrase = "quero falar com alguém de verdade aí, não com robô";

    expect(currentRule(phrase)).toEqual({ humano: false, opt_out: false });
    expect(queriedIds(phrase)).toEqual(["humano", "opt_out"]);
  });

  it("the opt-out rule matched: neither question is sent; in the turn it also hands off the conversation", () => {
    for (const phrase of ["PARAR", "me deixa em paz", "Para com isso, chama o dono"]) {
      expect(currentRule(phrase).opt_out, phrase).toBe(true);
      expect(detectHumanHandoffRequest(phrase), `${phrase}: a regra de pessoa sozinha não pega`).toBe(false);
      expect(queriedIds(phrase), phrase).toEqual([]);
    }
  });

  it("the human-request rule matched: no human question, but the opt-out question is sent", () => {
    const phrase = "quero falar com um atendente";
    expect(currentRule(phrase).humano).toBe(true);
    expect(queriedIds(phrase)).toEqual(["opt_out"]);
  });

  it("both rules matched: no question and therefore no call", () => {
    expect(queriedIds("me deixa em paz, quero falar com um atendente")).toEqual([]);
  });

  it("burst: a human request matched in an earlier unanswered message suppresses the next human question", () => {
    const burst = ["quero falar com um atendente", "por favor, alguém de verdade"];
    expect(currentRule(burst[1]!).humano, "a 2ª, sozinha, a regra não pega (controle)").toBe(false);
    expect(regraDoWorker(burst, [])).toEqual({ humano: true, opt_out: false });
    expect(pedidosAPerguntar(ENABLED, regraDoWorker(burst, [])).map((p) => p.id)).toEqual(["opt_out"]);
    expect(regraDoWorker(["PARAR", "oi"], []), "o descadastro numa anterior pega os dois").toEqual({ humano: true, opt_out: true });
  });

  it("handoff keywords from eligible agents count in any burst message", () => {
    expect(regraDoWorker(["chama o gerente", "rápido"], [])).toEqual({ humano: false, opt_out: false });
    expect(regraDoWorker(["chama o gerente", "rápido"], ["gerente"])).toEqual({ humano: true, opt_out: false });
  });

  it("a paused task asks nothing; disabled Jev asks nothing", () => {
    const humanOnly = lerConfigDoJev({ jev: { ligado: true, aceite: CONSENT, tarefas: { opt_out: { estado: "desligada" } } } });
    expect(queriedIds("oi", humanOnly)).toEqual(["humano"]);
    expect(queriedIds("oi", lerConfigDoJev({ jev: { ligado: false, aceite: CONSENT } }))).toEqual([]);
  });

  it("a new task starts observing (R7) and the question carries its state", () => {
    expect(pedidosAPerguntar(ENABLED, { humano: false, opt_out: false }).map((p) => [p.id, p.estado])).toEqual([
      ["humano", "observando"],
      ["opt_out", "observando"],
    ]);
  });
});

describe("denominator: only where the agent turn would run", () => {
  it("with everything available, runs (control)", () => {
    expect(turnoRodaria(RUNNING_TURN)).toBe(true);
  });

  it.each([
    ["com o atendimento delegado a um sistema de fora (o modo externo, que o dreno descarta)", { atendimentoExterno: true }],
    ["sem ninguém que atenda o número (o portão do dreno, sem os pausados)", { sessaoTemQuemAtenda: false }],
    ["com pessoa no comando, conversa silenciada ou fora da lista do canal", { iaPodeResponder: false }],
    ["com o contato bloqueado", { contatoBloqueado: true }],
    ["com OUTRA conversa do contato com uma pessoa", { contatoComUmaPessoa: true }],
    ["numa conversa de grupo", { grupo: true }],
  ])("%s does not run", (_case, fact) => {
    expect(turnoRodaria({ ...RUNNING_TURN, ...fact })).toBe(false);
  });
});

describe("the threshold", () => {
  it("human: 0,9; opt-out: 0,8 — 'Doy de baja la pauta?' (0,79) remains no, a deliberate rule negative", () => {
    expect(CORTE_DO_PEDIDO).toEqual({ humano: 0.9, opt_out: 0.8 });
    expect(rotuloDoPedido("humano", 0.9)).toBe("sim");
    expect(rotuloDoPedido("humano", 0.97)).toBe("sim");
    expect(rotuloDoPedido("humano", 0.84)).toBe("nao");
    expect(rotuloDoPedido("humano", 0.8999)).toBe("nao");


    expect(rotuloDoPedido("opt_out", 0.84)).toBe("sim");
    expect(rotuloDoPedido("opt_out", 0.8)).toBe("sim");
    expect(rotuloDoPedido("opt_out", 0.79)).toBe("nao");
    expect(rotuloDoPedido("opt_out", 0.02)).toBe("nao");
  });
});



type Row = Record<string, unknown>;

const JEV_KINDS = new Set(["jev_pedido_de_humano", "jev_parar_de_receber"]);

function fakeAdmin(refuse: Record<string, { code: string; message: string }> = {}, warnings: Row[] = []) {
  const insertedItems: Record<string, Row[]> = {};
  const operations: string[] = [];
  const sameNotification = (a: Row, b: Row) =>
    a.organization_id === b.organization_id && a.kind === b.kind && a.ref_id === b.ref_id;
  const admin = {
    from: (table: string) => ({
      insert: async (rows: Row | Row[]) => {
        operations.push(`${table}.insert`);
        const error = refuse[table];
        if (error) return { error: error };
        const newItems = Array.isArray(rows) ? rows : [rows];
        if (table === "agent_inbox_items") {
          if (newItems.some((n) => JEV_KINDS.has(String(n.kind)) && warnings.some((a) => sameNotification(a, n)))) {
            return { error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          warnings.push(...newItems.map((n) => ({ status: "open", ...n })));
        }
        (insertedItems[table] ??= []).push(...newItems);
        return { error: null };
      },
      update: (change: Row) => {
        operations.push(`${table}.update`);
        const filters: Array<[string, unknown]> = [];
        const query = {
          eq: (column: string, value: unknown) => (filters.push([column, value]), query),
          then: (ok: (v: { error: null }) => unknown) => {
            for (const a of warnings) if (filters.every(([c, v]) => a[c] === v)) Object.assign(a, change);
            return Promise.resolve({ error: null }).then(ok);
          },
        };
        return query;
      },
    }),
  };
  return { admin: admin as unknown as Parameters<typeof observarPedidos>[0], inseridas: insertedItems, operacoes: operations, avisos: warnings };
}

function responseWithNoul(noul: Record<string, number>): Response {
  return new Response(
    JSON.stringify({
      model: "jev-1.13.0",
      answers: Object.fromEntries(Object.entries(noul).map(([id, v]) => [id, { type: "noul", noul: v }])),
      usage: { input_tokens: 420, output_tokens: 2 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}


let seq = 0;
function input(over: Partial<EntradaDosPedidos> = {}): EntradaDosPedidos {
  return {
    organizationId: `org-pedidos-${++seq}`,
    conversationId: "33333333-3333-4333-8333-333333333333",
    messageId: "44444444-4444-4444-8444-444444444444",
    contactId: "55555555-5555-4555-8555-555555555555",
    agentId: "66666666-6666-4666-8666-666666666666",
    mensagem: "quero falar com alguém de verdade, meu telefone é (11) 98765-4321",
    idioma: "en",
    config: ENABLED,
    regraPegou: { humano: false, opt_out: false },
    turno: RUNNING_TURN,
    ...over,
  };
}

const deps = (fetchImpl: ReturnType<typeof vi.fn>) => ({
  buscarChave: async () => "apikey_de_teste_0000",
  fetchImpl: fetchImpl as unknown as typeof fetch,
});

describe("observarPedidos", () => {
  it("asks both in one call WITHOUT phone and writes one text-free row per question", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn().mockResolvedValue(responseWithNoul({ humano: 0.97, opt_out: 0.02 }));
    const e = input();
    const r = await observarPedidos(admin, e, deps(fetchImpl));

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchImpl.mock.calls[0]![1] as RequestInit).body)) as {
      state: string;
      questions: Record<string, { type: string }>;
    };
    expect(Object.keys(body.questions)).toEqual(["humano", "opt_out"]);
    expect(body.questions.humano!.type).toBe("noul");
    expect(body.state).toContain("[PHONE]");
    expect(body.state).not.toContain("98765-4321");

    expect(r.respondidos.map((p) => [p.id, p.rotulo])).toEqual([
      ["humano", "sim"],
      ["opt_out", "nao"],
    ]);
    expect(r.nova, "a observação desta mensagem entrou agora").toBe(true);
    expect(insertedItems.jev_observacoes).toEqual([
      expect.objectContaining({
        organization_id: e.organizationId,
        tarefa: "humano",
        estado: "observando",
        conversation_id: e.conversationId,
        message_id: e.messageId,
        rotulo_jev: "sim",
        probabilidade_jev: 0.97,
        rotulo_atual: "nao",
        modelo: "jev-1.13.0",
      }),
      expect.objectContaining({ tarefa: "opt_out", rotulo_jev: "nao", probabilidade_jev: 0.02, rotulo_atual: "nao" }),
    ]);

    const everything = JSON.stringify(insertedItems);
    expect(everything).not.toContain("alguém de verdade");
    expect(everything).not.toContain("98765");

    expect(insertedItems.llm_calls).toEqual([
      expect.objectContaining({
        organization_id: e.organizationId,
        contact_id: e.contactId,
        agent_id: e.agentId,
        purpose: "jev_pedidos",
        provider: "typesafe",
        model: "typesafe/jev-1.13.0",
        input_tokens: 420,
        status: "ok",
        origem_da_escolha: "jev_observacao",
      }),
    ]);
    expect(typeof insertedItems.llm_calls![0]!.cost_cents).toBe("number");
  });

  it("one rule matched: only the other question is sent and recorded", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn().mockResolvedValue(responseWithNoul({ opt_out: 0.3 }));
    await observarPedidos(admin, input({ regraPegou: { humano: true, opt_out: false } }), deps(fetchImpl));
    const body = JSON.parse(String((fetchImpl.mock.calls[0]![1] as RequestInit).body)) as { questions: object };
    expect(Object.keys(body.questions)).toEqual(["opt_out"]);
    expect(insertedItems.jev_observacoes!.map((l) => l.tarefa)).toEqual(["opt_out"]);
  });

  it.each([
    ["a regra pegou as duas", { regraPegou: { humano: true, opt_out: true } }],
    ["o turno não rodaria", { turno: { ...RUNNING_TURN, contatoBloqueado: true } }],
    ["o número não tem quem atenda", { turno: { ...RUNNING_TURN, sessaoTemQuemAtenda: false } }],
    ["outra conversa do contato está com uma pessoa", { turno: { ...RUNNING_TURN, contatoComUmaPessoa: true } }],
    ["o Jev está desligado", { config: lerConfigDoJev({}) }],
    ["a mensagem é só mídia", { mensagem: "   " }],
  ])("%s: no call, no row", async (_case, over) => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn();
    expect(await observarPedidos(admin, input(over), deps(fetchImpl))).toMatchObject({ respondidos: [], nova: false });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(insertedItems).toEqual({});
  });

  it("a rejected key creates a Runs error row without an observation", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn().mockResolvedValue(new Response("{}", { status: 401 }));
    expect((await observarPedidos(admin, input(), deps(fetchImpl))).respondidos).toEqual([]);
    expect(insertedItems.jev_observacoes).toBeUndefined();
    expect(insertedItems.llm_calls).toEqual([
      expect.objectContaining({
        purpose: "jev_pedidos",
        status: "erro",
        error_code: "jev_credencial_invalida",
        http_status: 401,
        origem_da_escolha: "jev_observacao",
      }),
    ]);
  });

  it("downtime (transient): nothing stored and never throws", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    expect((await observarPedidos(admin, input(), deps(fetchImpl))).respondidos).toEqual([]);
    expect(insertedItems).toEqual({});
  });

  it("same message again (drain retry): duplicate observation rejected, call cost recorded, not new", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin({ jev_observacoes: { code: "23505", message: "duplicate key" } });
    const fetchImpl = vi.fn().mockResolvedValue(responseWithNoul({ humano: 0.5, opt_out: 0.5 }));
    const r = await observarPedidos(admin, input(), deps(fetchImpl));
    expect(insertedItems.llm_calls).toHaveLength(1);
    expect(r.nova).toBe(false);
  });

  it("an invalid probability does not become an observation while the other still does", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const fetchImpl = vi.fn().mockResolvedValue(responseWithNoul({ humano: 1.7, opt_out: 0.95 }));
    const r = await observarPedidos(admin, input(), deps(fetchImpl));
    expect(r.respondidos.map((p) => p.id)).toEqual(["opt_out"]);
    expect(insertedItems.jev_observacoes!.map((l) => l.tarefa)).toEqual(["opt_out"]);
  });
});



const NOTIFYING = (tasks: Record<string, "decidindo" | "observando" | "desligada">) =>
  lerConfigDoJev({
    jev: {
      ligado: true,
      aceite: CONSENT,
      tarefas: Object.fromEntries(Object.entries(tasks).map(([id, state]) => [id, { estado: state }])),
    },
  });

const SENTIMENT_DID_NOT_CALL = { chamouUmaPessoa: false };

const AVAILABLE: AConversaAgora = { encerrada: false, comUmaPessoa: false };


async function observeAndNotify(
  admin: Parameters<typeof observarPedidos>[0],
  e: EntradaDosPedidos,
  noul: Record<string, number>,
  sentiment = SENTIMENT_DID_NOT_CALL,
  readConversation: () => Promise<AConversaAgora | null> = async () => AVAILABLE,
) {
  const o = await observarPedidos(admin, e, deps(vi.fn().mockResolvedValue(responseWithNoul(noul))));
  await avisarAEquipe(admin, o, sentiment, readConversation);
  return o;
}

describe("Notify the team", () => {
  it("a detected request opens ONE Central notification linked to the conversation without customer text", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const e = input({ config: NOTIFYING({ humano: "decidindo" }) });
    await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.02 });

    expect(insertedItems.agent_inbox_items).toEqual([
      {
        organization_id: e.organizationId,
        kind: "jev_pedido_de_humano",
        severity: "warn",
        title: AVISOS_DOS_PEDIDOS.humano.titulo,
        body: AVISOS_DOS_PEDIDOS.humano.corpo,
        ref_kind: "conversation",
        ref_id: e.conversationId,
      },
    ]);

    const fromNotification = JSON.stringify(insertedItems.agent_inbox_items);
    expect(fromNotification).not.toContain("alguém de verdade");
    expect(fromNotification).not.toContain("98765");

    expect(insertedItems.jev_observacoes!.map((l) => [l.tarefa, l.estado, l.rotulo_jev])).toEqual([
      ["humano", "decidindo", "sim"],
      ["opt_out", "observando", "nao"],
    ]);
    expect(insertedItems.llm_calls![0]).toMatchObject({ origem_da_escolha: "jev", status: "ok" });
  });


  it.each([
    ["observando, ele percebe e só conta", NOTIFYING({}), 0.97],
    ["abaixo do corte (0,79), nenhum aviso", NOTIFYING({ humano: "decidindo" }), 0.79],
  ])("%s", async (_case, config, noul) => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    await observeAndNotify(admin, input({ config }), { humano: noul, opt_out: 0.02 });
    expect(insertedItems.jev_observacoes, "a pergunta saiu (controle)").toHaveLength(2);
    expect(insertedItems.agent_inbox_items).toBeUndefined();
  });

  it("observing: the cost row says it only observed (origin control)", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    await observeAndNotify(admin, input(), { humano: 0.97, opt_out: 0.02 });
    expect(insertedItems.llm_calls![0]).toMatchObject({ origem_da_escolha: "jev_observacao" });
  });

  it("sentiment on the same message called a human: human notification suppressed, opt-out notification opens, both observations remain", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const e = input({ config: NOTIFYING({ humano: "decidindo", opt_out: "decidindo" }) });
    await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.96 }, { chamouUmaPessoa: true });
    expect(insertedItems.agent_inbox_items!.map((l) => l.kind)).toEqual(["jev_parar_de_receber"]);
    expect(insertedItems.jev_observacoes!.map((l) => [l.tarefa, l.rotulo_jev])).toEqual([
      ["humano", "sim"],
      ["opt_out", "sim"],
    ]);
  });

  it("drain retry on the same message does not notify: the first execution already decided", async () => {
    const { admin, operacoes: operations } = fakeAdmin({ jev_observacoes: { code: "23505", message: "duplicate key" } });
    await observeAndNotify(admin, input({ config: NOTIFYING({ humano: "decidindo" }) }), { humano: 0.97, opt_out: 0.02 });
    expect(operations.filter((o) => o.startsWith("agent_inbox_items"))).toEqual([]);
  });

  it("an existing conversation/request notification reopens without duplication; a neighboring conversation gets its own", async () => {
    const e = input({ config: NOTIFYING({ humano: "decidindo" }) });
    const resolved = {
      organization_id: e.organizationId,
      kind: "jev_pedido_de_humano",
      ref_kind: "conversation",
      ref_id: e.conversationId,
      status: "resolved",
      resolved_at: "2026-09-20T00:00:00.000Z",
      created_at: "2026-07-26T00:00:00.000Z",
    };
    const { admin, inseridas: insertedItems, avisos: warnings, operacoes: operations } = fakeAdmin({}, [resolved]);
    const before = Date.now();
    await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.02 });
    expect(insertedItems.agent_inbox_items).toBeUndefined();
    expect(warnings).toEqual([expect.objectContaining({ ref_id: e.conversationId, status: "open", resolved_at: null })]);
    expect(operations).toContain("agent_inbox_items.update");


    expect(Date.parse(String(warnings[0]!.created_at)), "o aviso reaberto tem a data do pedido novo").toBeGreaterThanOrEqual(before);

    const neighbor = "77777777-7777-4777-8777-777777777777";
    await observeAndNotify(admin, { ...e, conversationId: neighbor }, { humano: 0.97, opt_out: 0.02 });
    expect(insertedItems.agent_inbox_items!.map((l) => l.ref_id)).toEqual([neighbor]);
    expect(warnings).toHaveLength(2);
  });

  it("an open notification with a new request moves to now without duplication", async () => {
    const e = input({ config: NOTIFYING({ humano: "decidindo" }) });
    const opened = {
      organization_id: e.organizationId,
      kind: "jev_pedido_de_humano",
      ref_kind: "conversation",
      ref_id: e.conversationId,
      status: "open",
      created_at: "2026-07-26T00:00:00.000Z",
    };
    const { admin, avisos: warnings } = fakeAdmin({}, [opened]);
    const before = Date.now();
    await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.02 });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ status: "open" });
    expect(Date.parse(String(warnings[0]!.created_at))).toBeGreaterThanOrEqual(before);
  });

  it("a different request type in the same conversation is a different notification", async () => {
    const e = input({ config: NOTIFYING({ humano: "decidindo", opt_out: "decidindo" }) });
    const { admin, inseridas: insertedItems } = fakeAdmin({}, [
      { organization_id: e.organizationId, kind: "jev_pedido_de_humano", ref_kind: "conversation", ref_id: e.conversationId, status: "open" },
    ]);
    await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.96 });
    expect(insertedItems.agent_inbox_items!.map((l) => l.kind)).toEqual(["jev_parar_de_receber"]);
  });

  it.each([
    ["com uma pessoa (assumida ou passada depois da mensagem)", { encerrada: false, comUmaPessoa: true }, ["jev_parar_de_receber"]],
    ["encerrada", { encerrada: true, comUmaPessoa: false }, []],
    ["encerrada e com uma pessoa", { encerrada: true, comUmaPessoa: true }, []],
    ["sem ninguém (controle)", AVAILABLE, ["jev_pedido_de_humano", "jev_parar_de_receber"]],
    ["não deu para ler: o aviso abre (é informação)", null, ["jev_pedido_de_humano", "jev_parar_de_receber"]],
  ] as const)("the conversation reread before notification: %s", async (_case, conversation, kinds) => {
    const { admin, inseridas: insertedItems } = fakeAdmin();
    const e = input({ config: NOTIFYING({ humano: "decidindo", opt_out: "decidindo" }) });
    const o = await observeAndNotify(admin, e, { humano: 0.97, opt_out: 0.96 }, SENTIMENT_DID_NOT_CALL, async () => conversation);
    expect(o.respondidos.map((p) => p.rotulo), "os dois pedidos passaram do corte (controle)").toEqual(["sim", "sim"]);
    expect((insertedItems.agent_inbox_items ?? []).map((l) => l.kind)).toEqual(kinds);
    expect(insertedItems.jev_observacoes, "a observação fica gravada do mesmo jeito").toHaveLength(2);
  });

  it("the conversation is reread only when there is something to notify", async () => {
    const readConversation = vi.fn(async () => AVAILABLE);
    const { admin } = fakeAdmin();
    await observeAndNotify(admin, input({ config: NOTIFYING({ humano: "decidindo" }) }), { humano: 0.5, opt_out: 0.02 }, SENTIMENT_DID_NOT_CALL, readConversation);
    expect(readConversation).not.toHaveBeenCalled();
    await observeAndNotify(admin, input({ config: NOTIFYING({ humano: "decidindo" }) }), { humano: 0.97, opt_out: 0.02 }, SENTIMENT_DID_NOT_CALL, readConversation);
    expect(readConversation).toHaveBeenCalledTimes(1);
  });

  it("observation failure unrelated to retry still counts as new and sends the notification", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin({ jev_observacoes: { code: "57014", message: "canceling statement due to statement timeout" } });
    const o = await observeAndNotify(admin, input({ config: NOTIFYING({ humano: "decidindo" }) }), { humano: 0.97, opt_out: 0.02 });
    expect(o.nova).toBe(true);
    expect(insertedItems.agent_inbox_items!.map((l) => l.kind)).toEqual(["jev_pedido_de_humano"]);
  });

  it("R3: notifying writes only its own tables and Central, and never throws", async () => {
    const e = input({ config: NOTIFYING({ humano: "decidindo", opt_out: "decidindo" }) });
    const { admin, inseridas: insertedItems, operacoes: operations } = fakeAdmin({}, [
      { organization_id: e.organizationId, kind: "jev_parar_de_receber", ref_kind: "conversation", ref_id: e.conversationId, status: "resolved" },
    ]);
    const o = await observeAndNotify(admin, e, { humano: 0.99, opt_out: 0.99 });
    expect(o.respondidos.map((p) => p.rotulo)).toEqual(["sim", "sim"]);
    expect(insertedItems.agent_inbox_items!.map((l) => l.kind)).toEqual(["jev_pedido_de_humano"]);
    expect([...new Set(operations)].sort()).toEqual([
      "agent_inbox_items.insert",
      "agent_inbox_items.update",
      "jev_observacoes.insert",
      "llm_calls.insert",
    ]);
  });

  it("Central rejects the write: notification absent, observation and cost remain, nothing throws", async () => {
    const { admin, inseridas: insertedItems } = fakeAdmin({ agent_inbox_items: { code: "23514", message: "check violation" } });
    const o = await observeAndNotify(admin, input({ config: NOTIFYING({ humano: "decidindo" }) }), { humano: 0.97, opt_out: 0.02 });
    expect(o.respondidos).toHaveLength(2);
    expect(insertedItems.jev_observacoes).toHaveLength(2);
    expect(insertedItems.llm_calls).toHaveLength(1);
    expect(insertedItems.agent_inbox_items).toBeUndefined();
  });
});
