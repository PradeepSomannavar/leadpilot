import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import type { LoadedRouter, RouterMember } from "@/lib/agent-engine/agent/router-config";
import {
  avaliarAgentePeloPublico,
  ErroDeLeituraDoPublico,
  filtrarMembrosPeloPublico,
} from "@/lib/agent-engine/agent/publico-no-roteador";
import type { FatosDoContato, PublicoDoAgente } from "@/lib/agent-engine/agent/publico-do-gatilho";
import { registrarFalha } from "@/lib/ai/decisao/disjuntor";
import {
  consultarJevNoRoteador,
  MEMBROS_NO_MAXIMO,
  perguntaDoRoteador,
  registrarRoteadorDoJev,
  type EscolhaDoJev,
} from "@/lib/ai/decisao/roteador";

const ADMIN = "22222222-2222-4222-8222-222222222222";
const ENABLED = { jev: { ligado: true, aceite: { em: "2026-09-23T12:00:00.000Z", por: ADMIN } } };


let seq = 0;
const newOrg = () => `org-roteador-${++seq}`;

const MEMBERS: RouterMember[] = [
  { agentId: "agente-vendas", intentName: "vendas", intentDescription: "Quer comprar", examples: ["quanto custa"] },
  { agentId: "agente-suporte", intentName: "suporte", intentDescription: "Tem um problema", examples: [] },
];

function poolWith(settings: unknown): { pool: pg.Pool; consultas: Array<{ sql: string; params: unknown[] }> } {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: vi.fn(async (sql: string, params: unknown[]) => {
      queries.push({ sql, params });
      return { rows: [{ settings }] };
    }),
  } as unknown as pg.Pool;
  return { pool, consultas: queries };
}

function responseWith(choice: string, probabilities: Record<string, number> = { [choice]: 0.93 }): Response {
  return new Response(
    JSON.stringify({
      model: "jev-1.13.0",
      answers: { roteador: { type: "choice", choice: choice, probabilities: probabilities, confidence: 0.8 } },
      usage: { input_tokens: 400, output_tokens: 3 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

const input = (organizationId: string, message = "meu pedido não chegou", members = MEMBERS) => ({
  organizationId,
  mensagem: message,
  membros: members,
  contactId: "contato-1",
  jobId: "job-1",
});

const members = (n: number): RouterMember[] =>
  Array.from({ length: n }, (_, i) => ({
    agentId: `agente-${i}`,
    intentName: `intencao-${i}`,
    intentDescription: `Descrição ${i}`,
    examples: [],
  }));

describe("perguntaDoRoteador — a choice among router intents and none", () => {
  it("criteria match the existing AI prompt intent by intent", () => {
    expect(perguntaDoRoteador(MEMBERS)).toEqual({
      tipo: "choice",
      instrucao: expect.stringContaining("Client's last message"),
      criterios: {
        vendas: "Quer comprar. Exemplos: quanto custa.",
        suporte: "Tem um problema.",
        none: "None of the intents above applies.",
      },
    });
  });

  it(`from 1 to ${MEMBROS_NO_MAXIMO} members; outside that range does not ask (API would reject the whole call)`, () => {
    expect(perguntaDoRoteador([])).toBeNull();
    expect(perguntaDoRoteador(members(1))).not.toBeNull();
    const full = perguntaDoRoteador(members(MEMBROS_NO_MAXIMO));

    expect(full?.tipo === "choice" && Object.keys(full.criterios)).toHaveLength(255);
    expect(perguntaDoRoteador(members(MEMBROS_NO_MAXIMO + 1))).toBeNull();
  });
});

describe("consultarJevNoRoteador", () => {
  it("Jev disabled: sends nothing and the task counts as disabled", async () => {
    const { pool } = poolWith({});
    const fetchImpl = vi.fn();
    const jev = consultarJevNoRoteador(pool, input(newOrg()), { buscarChave: async () => "tsk_x", fetchImpl });
    expect(await jev.estado).toBe("desligada");
    expect(await jev.escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("enabled with no stored setting: the new task OBSERVES (R7), only its question and message without phone (R4/R6)", async () => {
    const { pool } = poolWith(ENABLED);
    const fetchImpl = vi.fn().mockResolvedValue(responseWith("suporte", { vendas: 0.05, suporte: 0.9, none: 0.05 }));
    const jev = consultarJevNoRoteador(pool, input(newOrg(), "meu pedido não chegou, liga no 11 98765-4321"), {
      buscarChave: async () => "tsk_x",
      baseUrl: "https://jev.duble.test",
      fetchImpl,
    });

    expect(await jev.estado).toBe("observando");
    expect(await jev.escolha).toMatchObject({
      estado: "observando",
      veredito: { intentName: "suporte", confidence: 0.9 },
      modelo: "jev-1.13.0",
      tokensDeEntrada: 400,
    });
    const call = fetchImpl.mock.calls[0]!;
    const body = JSON.parse(String(call[1]?.body)) as {
      state: string;
      questions: Record<string, unknown>;
    };
    expect(Object.keys(body.questions)).toEqual(["roteador"]);
    expect(body.state).toContain("meu pedido não chegou");
    expect(body.state).not.toContain("98765-4321");
  });

  it("none becomes a null intent with its probability; an unlisted option becomes null with zero confidence", async () => {
    const none = consultarJevNoRoteador(poolWith(ENABLED).pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(responseWith("none", { none: 0.95 })),
    });
    expect((await none.escolha)?.veredito).toEqual({ intentName: null, confidence: 0.95 });



    const invented = consultarJevNoRoteador(poolWith(ENABLED).pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(responseWith("financeiro", { financeiro: 0.99 })),
    });
    expect((await invented.escolha)?.veredito).toEqual({ intentName: null, confidence: 0 });
  });

  it("company-disabled task does not ask", async () => {
    const { pool } = poolWith({ jev: { ...ENABLED.jev, tarefas: { roteador: { estado: "desligada" } } } });
    const fetchImpl = vi.fn();
    const jev = consultarJevNoRoteador(pool, input(newOrg()), { buscarChave: async () => "tsk_x", fetchImpl });
    expect(await jev.estado).toBe("desligada");
    expect(await jev.escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a router with too many intents for one question does not ask or delay anyone", async () => {
    const fetchImpl = vi.fn();
    const jev = consultarJevNoRoteador(poolWith(ENABLED).pool, input(newOrg(), "oi", members(MEMBROS_NO_MAXIMO + 1)), {
      buscarChave: async () => "tsk_x",
      fetchImpl,
    });
    expect(await jev.escolha).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("an empty message (uncaptioned media) does not read the database", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg(), "   "), { buscarChave: async () => "tsk_x" });
    expect(await jev.estado).toBe("desligada");
    expect(await jev.escolha).toBeNull();
    expect(queries).toEqual([]);
  });

  it("a malformed member without examples is not rejected: uses the existing AI", async () => {
    const malformed = [{ agentId: "a", intentName: "x", intentDescription: "y" }] as unknown as RouterMember[];
    const jev = consultarJevNoRoteador(poolWith(ENABLED).pool, input(newOrg(), "oi", malformed), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn(),
    });
    await expect(jev.escolha).resolves.toBeNull();
  });

  it("rejected key: Runs error row at the router point, with opinion-only origin", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 401 })),
    });
    expect(await jev.escolha).toBeNull();
    const error = queries.find((c) => /insert into public\.llm_calls/.test(c.sql));
    expect(error?.sql).toMatch(/'erro'/);
    expect(error?.sql).toMatch(/'jev_observacao'\)/);
    expect(error?.params).toEqual(
      expect.arrayContaining(["intent_router", "contato-1", "job-1", "jev_credencial_invalida", 401]),
    );
  });
});

const CHOICE: EscolhaDoJev = {
  estado: "observando",
  veredito: { intentName: "suporte", confidence: 0.9 },
  confianca: 0.8,
  modelo: "jev-1.13.0",
  tokensDeEntrada: 400,
  tokensDeSaida: 3,
  latenciaMs: 250,
};

describe("what is recorded", () => {
  it("observing: the pair in jev_observacoes AND cost in llm_calls in the same statement with each agent", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(responseWith("suporte", { suporte: 0.9 })),
    });
    jev.observar({
      conversationId: "conversa-1",
      messageId: "mensagem-1",
      rotuloDe: (v) => (v.intentName === "suporte" ? "agente-suporte" : "agente-vendas"),
      vereditoDaIa: { intentName: "vendas", confidence: 0.7 },
      decidiu: false,
      aIaCobriu: false,
    });
    await vi.waitFor(() => expect(queries.some((c) => /jev_observacoes/.test(c.sql))).toBe(true));

    const write = queries.find((c) => /jev_observacoes/.test(c.sql))!;
    expect(write.sql).toMatch(/insert into public\.llm_calls/);
    expect(write.sql).toMatch(/'intent_router', 'typesafe'/);
    expect(write.params).toEqual(
      expect.arrayContaining([
        "roteador",
        "observando",
        "conversa-1",
        "mensagem-1",
        "agente-suporte",
        "agente-vendas",
        "jev_observacao",
        "typesafe/jev-1.13.0",
      ]),
    );
  });

  it("observing without the existing AI leaves its side null (unpaired); deciding uses jev origin", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(responseWith("suporte")),
    });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: true, aIaCobriu: false });
    await vi.waitFor(() => expect(queries.some((c) => /jev_observacoes/.test(c.sql))).toBe(true));
    const { params } = queries.find((c) => /jev_observacoes/.test(c.sql))!;

    expect(params[16]).toBeNull();
    expect(params[8]).toBe("jev");
  });

  it("observing without a Jev choice records nothing", async () => {
    const { pool, consultas: queries } = poolWith({});
    const jev = consultarJevNoRoteador(pool, input(newOrg()), { buscarChave: async () => "tsk_x" });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: false });
    await jev.escolha;
    await new Promise((r) => setTimeout(r, 0));
    expect(queries.filter((c) => /insert/.test(c.sql))).toEqual([]);
  });

  it("a throwing label does not become an unhandled rejection crashing the worker: becomes a warning", async () => {
    const { pool } = poolWith(ENABLED);
    const looseItems: unknown[] = [];
    const listen = (e: unknown) => looseItems.push(e);
    process.on("unhandledRejection", listen);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const jev = consultarJevNoRoteador(pool, input(newOrg()), {
        buscarChave: async () => "tsk_x",
        fetchImpl: vi.fn().mockResolvedValue(responseWith("suporte")),
      });
      jev.observar({
        conversationId: null,
        messageId: null,
        rotuloDe: () => {
          throw new Error("rótulo quebrado");
        },
        vereditoDaIa: null,
        decidiu: false,
        aIaCobriu: false,
      });
      await vi.waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining("não foi gravada")));
      expect(looseItems).toEqual([]);
    } finally {
      process.off("unhandledRejection", listen);
      warning.mockRestore();
    }
  });

  it("deciding with Jev down and existing AI covering: a coverage row with the reason", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 503 })),
    });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: true });
    await vi.waitFor(() => expect(queries.some((c) => /'reserva_do_jev'/.test(c.sql))).toBe(true));
    const coverage = queries.find((c) => /'reserva_do_jev'/.test(c.sql))!;
    expect(coverage.sql).toMatch(/insert into public\.llm_calls/);
    expect(coverage.sql).toMatch(/'intent_router', 'typesafe'/);
    expect(coverage.sql).toMatch(/'erro'/);
    expect(coverage.params).toEqual(expect.arrayContaining(["contato-1", "job-1", "jev_provedor_indisponivel", 503]));
  });

  it("deciding with a rejected key: the existing error row is relabeled as coverage without duplication", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: vi.fn(async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [{ settings: ENABLED, id: "linha-da-falha" }] };
      }),
    } as unknown as pg.Pool;
    const org = newOrg();
    const jev = consultarJevNoRoteador(pool, input(org), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 401 })),
    });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: true });
    await vi.waitFor(() => expect(queries.some((c) => /^update public\.llm_calls/.test(c.sql.trim()))).toBe(true));
    expect(queries.filter((c) => /insert into public\.llm_calls/.test(c.sql))).toHaveLength(1);
    expect(queries.find((c) => /^update/.test(c.sql.trim()))!.params).toEqual(["linha-da-falha", org]);
  });

  const offlineCases: Array<{ caso: string; codigo: string; chave: string | null; disjuntorAberto: boolean }> = [
    { caso: "no key", codigo: "jev_sem_credencial", chave: null, disjuntorAberto: false },
    { caso: "com o disjuntor aberto", codigo: "jev_disjuntor_aberto", chave: "tsk_x", disjuntorAberto: true },
  ];
  it.each(offlineCases)("deciding and $caso: coverage creates a row without an agreement observation", async ({ codigo: code, chave: key, disjuntorAberto: circuitOpen }) => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const org = newOrg();

    if (circuitOpen) registrarFalha({ organizationId: org, tarefa: "roteador" }, "limite_de_taxa");
    const fetchImpl = vi.fn();
    const jev = consultarJevNoRoteador(pool, input(org), { buscarChave: async () => key, fetchImpl });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: true });
    await vi.waitFor(() => expect(queries.some((c) => /'reserva_do_jev'/.test(c.sql))).toBe(true));
    const coverage = queries.find((c) => /'reserva_do_jev'/.test(c.sql))!;
    expect(coverage.sql).toMatch(/insert into public\.llm_calls/);
    expect(coverage.params).toEqual([org, "contato-1", "job-1", "typesafe/jev-1.13.0", null, code, null]);
    expect(queries.filter((c) => /jev_observacoes/.test(c.sql))).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("control: without a key while observing, nothing to record; the existing AI covered nobody", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), { buscarChave: async () => null });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: false });
    await jev.escolha;
    await new Promise((r) => setTimeout(r, 0));
    expect(queries.filter((c) => /insert|update/.test(c.sql))).toEqual([]);
  });

  it("control: while observing, a transient failure creates no row", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    const jev = consultarJevNoRoteador(pool, input(newOrg()), {
      buscarChave: async () => "tsk_x",
      fetchImpl: vi.fn().mockResolvedValue(new Response("{}", { status: 503 })),
    });
    jev.observar({ conversationId: null, messageId: null, rotuloDe: () => "a", vereditoDaIa: null, decidiu: false, aIaCobriu: false });
    await jev.escolha;
    await new Promise((r) => setTimeout(r, 0));
    expect(queries.filter((c) => /insert|update/.test(c.sql))).toEqual([]);
  });

  it("without observation (test screen, R5): only cost, no agreement row", async () => {
    const { pool, consultas: queries } = poolWith(ENABLED);
    await registrarRoteadorDoJev(pool, {
      organizationId: newOrg(),
      contactId: null,
      jobId: null,
      jev: CHOICE,
      decidiu: false,
      observacao: null,
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toMatch(/insert into public\.llm_calls/);
    expect(queries[0]!.sql).not.toMatch(/jev_observacoes/);

    expect(queries[0]!.params[8]).toBe("jev_teste");
  });

  it("a database write failure does not throw", async () => {
    const pool = { query: vi.fn().mockRejectedValue(new Error("banco fora")) } as unknown as pg.Pool;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(
      registrarRoteadorDoJev(pool, {
        organizationId: newOrg(),
        contactId: null,
        jobId: null,
        jev: CHOICE,
        decidiu: false,
        observacao: { conversationId: null, messageId: null, rotuloDoJev: "a", rotuloDaIa: "b" },
      }),
    ).resolves.toBeUndefined();
    warning.mockRestore();
  });
});

describe("Jev history awaits TypeSafe (DEC-012, choice 2)", () => {
  it("even with stored history consent and prior messages available, only the current message is sent", async () => {
    const storedConsent = { em: "2026-09-29T12:00:00.000Z", por: ADMIN, versao: 2 };
    const { pool } = poolWith({ jev: { ...ENABLED.jev, contexto_roteador: storedConsent } });
    const fetchImpl = vi.fn().mockResolvedValue(responseWith("vendas"));

    const previousItems = { recentMessages: [{ direction: "inbound", body: "Quero comprar" }], contextMessageCount: 4 };
    const jev = consultarJevNoRoteador(pool, { ...input(newOrg(), "a primeira"), ...previousItems } as never, {
      buscarChave: async () => "tsk_x", fetchImpl,
    });
    await jev.escolha;
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1].body));
    expect(body.state).toBe("a primeira");
  });
});

describe("#3917 — CRM context enters the question sent to Jev", () => {
  const FACTS = {
    funis: [{ funil: "Experiência", etapas: ["Pós-viagem"] }],
    etiquetas: ["cliente", "viagem-fechada"],
    funisOmitidos: 0,
    etiquetasOmitidas: 0,
  };

  it("without facts, the question is unchanged with no context characters", () => {
    const withoutFacts = perguntaDoRoteador(MEMBERS);
    const empty = perguntaDoRoteador(MEMBERS, {
      funis: [],
      etiquetas: [],
      funisOmitidos: 0,
      etiquetasOmitidas: 0,
    });
    expect(empty).toEqual(withoutFacts);
    expect(withoutFacts?.instrucao).not.toContain("Fatos do CRM");
  });

  it("with facts, pipeline, stage and tag enter the instruction AFTER the request", () => {
    const p = perguntaDoRoteador(MEMBERS, FACTS);
    expect(p?.instrucao).toContain("This contact's CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):");
    expect(p?.instrucao).toContain('Funil "Experiência"');
    expect(p?.instrucao).toContain('"Pós-viagem"');
    expect(p?.instrucao).toContain("negócio ABERTO");
    expect(p?.instrucao).toContain("Etiquetas do contato: cliente, viagem-fechada");

    expect(p?.instrucao?.indexOf("Client's last message")).toBeLessThan(
      p?.instrucao?.indexOf("Fatos do CRM deste contato") ?? -1,
    );

    expect(p?.criterios).toEqual(perguntaDoRoteador(MEMBERS)?.criterios);
  });

  it("context reaches Jev through the TURN read, only once per decision", async () => {
    const facts = vi.fn(async () => FACTS);


    const fetchImpl = vi.fn(async (_input: URL | RequestInfo, _init?: RequestInit) =>
      responseWith("suporte"),
    );
    const jev = consultarJevNoRoteador(
      poolWith(ENABLED).pool,
      { ...input(newOrg(), "Bom dia! Tudo bem?"), fatosDoCrmDoTurno: facts },
      { buscarChave: async () => "tsk_x", fetchImpl },
    );
    const choice = await jev.escolha;

    expect(choice?.veredito).toEqual({ intentName: "suporte", confidence: 0.93 });
    expect(facts).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0]!;
    const body = JSON.parse(String(call[1]?.body)) as {
      questions: { roteador: { instructions: string; criteria: Record<string, string> } };
    };
    expect(body.questions.roteador.instructions).toContain("This contact's CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):");
    expect(body.questions.roteador.instructions).toContain("Experiência");
    expect(body.questions.roteador.instructions).toContain("viagem-fechada");

    expect(body.questions.roteador.criteria.suporte).not.toContain("Experiência");
  });

  it("customer data typed into a stage or tag name is masked; ordinary names stay unchanged", async () => {
    const sentInstruction = async (facts: typeof FACTS): Promise<string> => {
      const fetchImpl = vi.fn(async (_input: URL | RequestInfo, _init?: RequestInit) =>
        responseWith("suporte"),
      );
      const jev = consultarJevNoRoteador(
        poolWith(ENABLED).pool,
        { ...input(newOrg(), "oi"), fatosDoCrmDoTurno: async () => facts },
        { buscarChave: async () => "tsk_x", fetchImpl },
      );
      await jev.escolha;
      const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)) as {
        questions: { roteador: { instructions: string } };
      };
      return body.questions.roteador.instructions;
    };

    const withData = await sentInstruction({
      funis: [{ funil: "Sales", etapas: ["Ligar 11 98765-4321"] }],
      etiquetas: ["cpf 123.456.789-09", "ana@exemplo.com"],
      funisOmitidos: 0,
      etiquetasOmitidas: 0,
    });
    expect(withData).toContain("This contact's CRM facts (OPEN deal and tags — context to decide the intent, NOT what to classify):");
    expect(withData).toContain('Funil "Vendas"');
    expect(withData).not.toContain("98765");
    expect(withData).not.toContain("123.456.789-09");
    expect(withData).not.toContain("ana@exemplo.com");
    expect(withData).toContain("[EMAIL]");


    const common = await sentInstruction(FACTS);
    expect(common).toContain('- Pipeline "Experiência", etapa "Pós-viagem": OPEN deal');
    expect(common).toContain("- Contact's tags: cliente, viagem-fechada");
  });

  it("a disabled task does NOT pay for facts reading", async () => {
    const facts = vi.fn(async () => FACTS);
    const jev = consultarJevNoRoteador(
      poolWith({}).pool,
      { ...input(newOrg(), "oi"), fatosDoCrmDoTurno: facts },
      { buscarChave: async () => "tsk_x" },
    );
    expect(await jev.escolha).toBeNull();
    expect(facts).not.toHaveBeenCalled();
  });

  it("a failed read does not crash the question: it is sent as before", async () => {
    const facts = vi.fn(async () => {
      throw new Error("banco fora");
    });
    const jev = consultarJevNoRoteador(
      poolWith(ENABLED).pool,
      { ...input(newOrg()), fatosDoCrmDoTurno: facts },
      { buscarChave: async () => "tsk_x", fetchImpl: async () => responseWith("vendas") },
    );
    expect((await jev.escolha)?.veredito.intentName).toBe("vendas");
    expect(facts).toHaveBeenCalledTimes(1);
  });
});

function emptyAudience(over: Partial<PublicoDoAgente> = {}): PublicoDoAgente {
  return {
    incluirEtiquetas: [],
    excluirEtiquetas: [],
    incluirFunis: [],
    excluirFunis: [],
    incluirOrigens: [],
    excluirOrigens: [],
    ...over,
  };
}

function testRouter(members: RouterMember[]): LoadedRouter {
  return {
    id: "router-1",
    name: "R",
    classifierModel: null,
    classifierProvider: null,
    sticky: false,
    minConfidence: 0.6,
    fallbackAgentId: null,
    members,
  };
}

const CLIENT: FatosDoContato = { etiquetas: ["cliente ativo"], funisAbertos: [], origem: "whatsapp" };

describe("filtrarMembrosPeloPublico — a blocked member never becomes a question (#3722)", () => {
  it("without a declared audience, returns the SAME router and does NOT read contact facts", async () => {
    const router = testRouter(MEMBERS);
    const readFacts = vi.fn(async () => CLIENT);

    const filter = await filtrarMembrosPeloPublico(router, readFacts);

    expect(filter.router).toBe(router);
    expect(filter.avaliado).toBe(false);
    expect(filter.rastro).toBeNull();
    expect(readFacts, "quem não configura público não paga consulta").not.toHaveBeenCalled();
  });

  it("removes blocked members, retains eligible ones and traces counts and rules", async () => {
    const router = testRouter([
      { ...MEMBERS[0]!, publico: emptyAudience({ excluirEtiquetas: ["cliente ativo"] }) },
      { ...MEMBERS[1]!, agentName: "Suporte", publico: null },
    ]);

    const filter = await filtrarMembrosPeloPublico(router, async () => CLIENT);

    expect(filter.router.members.map((m) => m.agentId)).toEqual(["agente-suporte"]);
    expect(filter.elegiveis).toBe(1);
    expect(filter.barrados).toBe(1);
    expect(filter.rastro).toMatchObject({
      origem: "roteador",
      contatoAvaliado: true,
      barrados: 1,
      escolhidoAgentId: null,
    });
    expect(filter.rastro?.candidatos.map((c) => [c.agentId, c.semPublico, c.decisao?.regra])).toEqual([
      ["agente-vendas", false, "barrado_por_etiqueta_excluida"],
      ["agente-suporte", true, undefined],
    ]);


    const question = perguntaDoRoteador(filter.router.members);
    expect(Object.keys(question?.tipo === "choice" ? question.criterios : {})).toEqual(["suporte", "none"]);
  });

  it("a facts-read error propagates typed: the turn does not decide blindly", async () => {
    const router = testRouter([
      { ...MEMBERS[0]!, publico: emptyAudience({ excluirEtiquetas: ["cliente ativo"] }) },
    ]);
    const readFacts = vi.fn(async () => {
      throw new Error("banco fora");
    });

    await expect(filtrarMembrosPeloPublico(router, readFacts)).rejects.toBeInstanceOf(
      ErroDeLeituraDoPublico,
    );
  });
});

describe("avaliarAgentePeloPublico — router fallback also has an audience (#3722)", () => {
  it("without a declared audience, reads no facts and generates no candidate", async () => {
    const readFacts = vi.fn(async () => CLIENT);
    const candidateItem = await avaliarAgentePeloPublico("fb", "Fallback", null, readFacts, 2);
    expect(candidateItem).toBeNull();
    expect(readFacts).not.toHaveBeenCalled();
  });

  it("with an audience, returns the candidate and traced decision", async () => {
    const candidateItem = await avaliarAgentePeloPublico(
      "fb",
      "Fallback",
      emptyAudience({ excluirEtiquetas: ["cliente ativo"] }),
      async () => CLIENT,
      2,
    );
    expect(candidateItem).toMatchObject({
      agentId: "fb",
      agentName: "Fallback",
      posicao: 2,
      semPublico: false,
      decisao: { passa: false, regra: "barrado_por_etiqueta_excluida", valor: "cliente ativo" },
    });
  });
});
