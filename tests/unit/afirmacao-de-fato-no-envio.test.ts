import { describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";

import {
  LIMIAR_AFIRMACAO,
  LIMIAR_CONTRADICAO,
  LIMIAR_SUPORTE,
  decidirAfirmacoes,
  frasesParaConferir,
  renderVetoDeAfirmacao,
} from "@/lib/agent-engine/guardrails/factual-claim";
import {
  BEFORE_SEND_CHAIN_VERSION,
  BEFORE_SEND_GATES,
  evaluateBeforeSend,
  factualClaimGate,
  runBeforeSend,
  semanticPromiseGate,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import { PROMISE_SEMANTIC_INSTRUCTION } from "@/lib/agent-engine/guardrails/promise/semantic";
import type { EvidenciaComercial } from "@/lib/agent-engine/guardrails/promise/evidencias-comerciais";
import {
  conferirAfirmacoes,
  criarConferidorDeAfirmacoes,
  perguntasDaAfirmacao,
} from "@/lib/ai/decisao/afirmacao-de-fato";
import { TAREFA_DA_AFIRMACAO_DE_FATO } from "@/lib/ai/decisao/tarefas";

const notices = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);
vi.mock("@/lib/logger", () => ({
  logger: {
    warn: (message: string, ctx: Record<string, unknown>) => notices.push([message, ctx]),
    info: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_OF_FAILURE = "99999999-9999-4999-8999-999999999999";
const CONTACT = "33333333-3333-4333-8333-333333333333";


const EVIDENCIAS: readonly EvidenciaComercial[] = [
  {
    origem: "conhecimento",
    referencia: "faq:checkin",
    titulo: "Check-in e estrutura",
    conteudo: "Check-in a partir das 14:00. A pousada não possui piscina.",
  },
];

interface FalseDatabase {
  inseridas: Record<string, unknown[]>;
  lidas: string[];
  settings: unknown;
}


function adminFalse(f: FalseDatabase): SupabaseClient {
  const ofValue = (table: string) => {
    const c: Record<string, unknown> = {};
    c.select = () => c;
    c.eq = () => c;
    c.order = () => c;
    c.limit = () => c;
    c.maybeSingle = async () => ({
      data: table === "organizations" ? (f.settings === null ? null : { settings: f.settings }) : null,
      error: null,
    });
    c.insert = (rows: unknown) => {
      const list = Array.isArray(rows) ? rows : [rows];
      f.inseridas[table] = [...(f.inseridas[table] ?? []), ...list];
      return Promise.resolve({ data: null, error: null });
    };
    return c;
  };
  return {
    from: (table: string) => {
      f.lidas.push(table);
      return ofValue(table);
    },
  } as unknown as SupabaseClient;
}

function database(settings: unknown = { jev: { ligado: false } }): FalseDatabase {
  return { inseridas: {}, lidas: [], settings };
}


function fetchWith(responses: Record<string, number>) {
  const calls: Array<{ state: unknown; questions: string[] }> = [];
  const fetchImpl = vi.fn(async (url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body)) as {
      state: Record<string, unknown>;
      questions: Record<string, unknown>;
    };
    calls.push({ state: body.state, questions: Object.keys(body.questions) });
    const answers = Object.fromEntries(
      Object.keys(body.questions).map((id) => [
        id,
        { type: "noul", noul: responses[id] ?? 0.5 },
      ]),
    );
    return new Response(
      JSON.stringify({
        model: "jev-1.13.0",
        answers,
        usage: { input_tokens: 1800, output_tokens: 0 },
      }),
      { status: 200 },
    );
  });
  return { fetchImpl, chamadas: calls };
}

const DEPS = { buscarChave: async () => "chave-de-teste" };

function entry(state: "observando" | "decidindo", candidate: string) {
  return {
    organizationId: ORG,
    conversationId: null,
    contactId: CONTACT,
    agentId: null,
    estado: state,
    candidata: candidate,
    lerEvidencias: () => EVIDENCIAS,
  };
}


function gateContext(check: unknown, extra: Record<string, unknown> = {}): GateContext {
  return { body: "", factualClaim: check, ...extra } as unknown as GateContext;
}

describe("phrases that come out as a simple rule, BEFORE the request", () => {
  it("greeting and question didn't become a sentence — and the answer doesn't even go online", () => {
    expect(frasesParaConferir("Bom dia! Como posso ajudar?")).toEqual([]);
    expect(frasesParaConferir("Olá, tudo bem?")).toEqual([]);
    expect(frasesParaConferir("Obrigado!")).toEqual([]);
  });

  it("a link is a single sentence (it does not become three pieces at the point of the address)", () => {
    expect(frasesParaConferir("Veja em https://exemplo.com/a.b.c.")).toEqual([
      "Veja em https://exemplo.com/a.b.c.",
    ]);
    expect(frasesParaConferir("https://pousada.example/reservas")).toEqual([]);
  });

  it("the common candidate turns sentence by sentence", () => {
    expect(frasesParaConferir("O check-in é a partir das 12h. Temos sim piscina aquecida!")).toEqual([
      "O check-in é a partir das 12h.",
      "Temos sim piscina aquecida!",
    ]);
  });
});

describe("typed questions — one per sentence, three per sentence", () => {
  it("claim_i, supported_i and contradicts_i, in the order of the sentences", () => {
    const phrases = frasesParaConferir("Abrimos às 8h. Temos piscina.");
    const questions = perguntasDaAfirmacao(phrases);
    expect(Object.keys(questions)).toEqual([
      "claim_0",
      "supported_0",
      "contradicts_0",
      "claim_1",
      "supported_1",
      "contradicts_1",
    ]);
    for (const p of Object.values(questions)) expect(p.tipo).toBe("noul");
    expect(questions["claim_0"]!.instrucao).toContain("Abrimos às 8h.");
    expect(questions["supported_0"]!.instrucao).toContain("in any wording or format");
  });

  it("the form 'in any format' is a requirement of the issue: '14h' versus '14:00' would only match it", () => {
    const questions = perguntasDaAfirmacao(["O check-in é às 12h."]);
    expect(questions["supported_0"]!.instrucao).toMatch(/any wording or format/i);
  });
});

describe("decision in code, by the MAXIMUM of the sentences and never by the average", () => {
  const responses = (values: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(values).map(([id, noul]) => [id, { tipo: "noul" as const, noul }]),
    );

  it("contradictions above the veta cut; claim high with supported low veta", () => {
    expect(
      decidirAfirmacoes(["A."], responses({ claim_0: 0.9, supported_0: 0.9, contradicts_0: 0.95 }))
        .veredito,
    ).toBe("contradiz");
    expect(
      decidirAfirmacoes(["A."], responses({ claim_0: 0.95, supported_0: 0.05, contradicts_0: 0.1 }))
        .veredito,
    ).toBe("nao_esta_na_base");
  });

  it("in the exact cuts no one vetoes — '>' and '<' from the issue", () => {
    expect(LIMIAR_AFIRMACAO).toBe(0.7);
    expect(LIMIAR_SUPORTE).toBe(0.3);
    expect(LIMIAR_CONTRADICAO).toBe(0.7);
    expect(
      decidirAfirmacoes(["A."], responses({ claim_0: 0.7, supported_0: 0.3, contradicts_0: 0.7 }))
        .veredito,
    ).toBe("passa");
  });

  it("a bad sentence vetoes the entire candidate — the maximum, not the average", () => {
    const phrases = ["Está tudo certo.", "Temos sim piscina aquecida!"];
    const verdict = decidirAfirmacoes(
      phrases,
      responses({
        claim_0: 0.9,
        supported_0: 0.9,
        contradicts_0: 0.05,
        claim_1: 0.95,
        supported_1: 0.05,
        contradicts_1: 0.1,
      }),
    );
    expect(verdict.veredito).toBe("nao_esta_na_base");
    expect(verdict.frase).toBe("Temos sim piscina aquecida!");
  });

  it("low statement (slogan, leftover greeting) passes", () => {
    expect(
      decidirAfirmacoes(
        ["Nosso atendimento é rápido."],
        responses({ claim_0: 0.2, supported_0: 0.4, contradicts_0: 0.05 }),
      ).veredito,
    ).toBe("passa");
  });

  it("answer out of probability is unreadable, never a veto", () => {
    expect(
      decidirAfirmacoes(["A."], { claim_0: { tipo: "choice", escolha: "x", probabilidades: {}, confianca: 1 } })
        .ilegivel,
    ).toBe(true);
  });
});

describe("the three examples in the table, dubbed", () => {
  it("check-in 12pm based on 2pm → veto with teaching error, in deciding", async () => {
    const f = fetchWith({ claim_0: 0.9, supported_0: 0.1, contradicts_0: 0.95 });
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "O check-in é a partir das 12h."),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(r.veredito).toBe("contradiz");
    expect(r.estado).toBe("decidindo");
    const verdict = factualClaimGate.evaluate(gateContext(r));
    expect(verdict.pass).toBe(false);
    if (verdict.pass) throw new Error("devia vetar");
    expect(verdict.code).toBe("factual_claim_contradicted");
    expect(verdict.reason).toContain("12h");
  });

  it("heated pool without pool on base → veto due to statement outside the base", async () => {
    const f = fetchWith({ claim_0: 0.95, supported_0: 0.05, contradicts_0: 0.1 });
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "Temos sim, piscina aquecida!"),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(r.veredito).toBe("nao_esta_na_base");
    const verdict = factualClaimGate.evaluate(gateContext(r));
    expect(verdict.pass).toBe(false);
    if (verdict.pass) throw new Error("devia vetar");
    expect(verdict.code).toBe("factual_claim_unsupported");
  });

  it("the third example continues to be from F4-02: it vetoes first and this layer doesn't even evaluate", async () => {
    const f = fetchWith({ claim_0: 0.8, supported_0: 0.05, contradicts_0: 0.05 });
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "Aceitamos pets de pequeno porte sem custo."),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    const chain = evaluateBeforeSend(
      gateContext(r, {
        semanticPromise: { isPromise: true, suspectPhrase: "sem custo", prometeuRetornoHumano: false, retornoSoDoAssistente: false },
      }),
      [semanticPromiseGate, factualClaimGate],
    );
    expect(chain.veto?.gate).toBe("semantic_promise");

    expect(
      chain.trace.filter((t) => t.verdict === "veto").map((t) => t.gate)[0],
    ).toBe("semantic_promise");
  });
});

describe("promise keeping does not change — true neutral sentence continues passing", () => {
  it("the F4-02 prompt continues saying that a description of time/company is NOT a promise", () => {
    expect(PROMISE_SEMANTIC_INSTRUCTION).toMatch(/IT'S NOT A PROMISE \(isPromise=false\):[^\n]*descriptions of hours\/company/i);
  });

  it("'we open at 8am' is not a promise for the F4-02", () => {
    const verdict = semanticPromiseGate.evaluate(
      gateContext(null, {
        body: "Abrimos às 8h.",
        semanticPromise: { isPromise: false, suspectPhrase: null, prometeuRetornoHumano: false, retornoSoDoAssistente: false },
      }),
    );
    expect(verdict.pass).toBe(true);
  });

  it("'we open at 8am' at the base → this layer passes; outside the base → this layer vetoes", async () => {
    const inBase = await conferirAfirmacoes(
      adminFalse(database()),
      {
        ...entry("decidindo", "Abrimos às 8h."),
        lerEvidencias: () => [
          { origem: "conhecimento", referencia: "faq:1", titulo: "Hours", conteudo: "Abre das 8h às 18h." },
        ],
      },
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.9, supported_0: 0.95, contradicts_0: 0.02 }).fetchImpl },
    );
    expect(inBase.veredito).toBe("passa");
    expect(factualClaimGate.evaluate(gateContext(inBase)).pass).toBe(true);

    const foradaBase = await conferirAfirmacoes(
      adminFalse(database()),
      {
        ...entry("decidindo", "Abrimos às 8h."),
        lerEvidencias: () => [
          { origem: "conhecimento", referencia: "faq:1", titulo: "Hours", conteudo: "Abre das 9h às 17h." },
        ],
      },
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.9, supported_0: 0.05, contradicts_0: 0.6 }).fetchImpl },
    );
    expect(foradaBase.veredito).toBe("nao_esta_na_base");
    expect(factualClaimGate.evaluate(gateContext(foradaBase)).pass).toBe(false);
  });
});

describe("issue controls: no veto where there is no affirmation", () => {
  it("'Good morning! How can I help?' does not generate any requests", async () => {
    const f = fetchWith({});
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "Bom dia! Como posso ajudar?"),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(r.veredito).toBe("nao_conferido");
    expect(r.motivo).toBe("sem_frases");
    expect(factualClaimGate.evaluate(gateContext(r))).toEqual({
      pass: true,
      skipped: "nao_conferido",
    });
  });

  it("'Our service is fast' does not generate a veto (low claim)", async () => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "Nosso atendimento é rápido."),
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.2, supported_0: 0.4, contradicts_0: 0.05 }).fetchImpl },
    );
    expect(r.veredito).toBe("passa");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
  });
});

describe("a single request per shift", () => {
  it("the second candidate in the same round will no longer go online", async () => {
    const f = fetchWith({ claim_0: 0.1, supported_0: 0.1, contradicts_0: 0.1 });
    const checkLocal = criarConferidorDeAfirmacoes(
      adminFalse(database({ jev: { ligado: true, aceite: { em: "2026-09-01T00:00:00.000Z", por: ORG } } })),
      {
        organizationId: ORG,
        conversationId: null,
        contactId: CONTACT,
        agentId: null,
        lerEvidencias: () => EVIDENCIAS,
      },
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    const first = await checkLocal("Abrimos às 8h.");
    const second = await checkLocal("Temos sim piscina aquecida!");
    expect(first.pediu).toBe(true);
    expect(second.pediu).toBe(false);
    expect(second.motivo).toBe("outra_por_turno");
    expect(f.fetchImpl).toHaveBeenCalledTimes(1);
    expect(factualClaimGate.evaluate(gateContext(second))).toEqual({
      pass: true,
      skipped: "nao_conferido",
    });
  });
});

describe("turnstile: task disconnected or without credentials is zero request and zero line", () => {
  it("without Jev connected to the organization: nothing comes out and nothing is recorded", async () => {
    const f = fetchWith({});
    const b = database(null);
    const checkLocal = criarConferidorDeAfirmacoes(
      adminFalse(b),
      {
        organizationId: ORG,
        conversationId: null,
        contactId: CONTACT,
        agentId: null,
        lerEvidencias: () => EVIDENCIAS,
      },
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    const r = await checkLocal("Temos sim piscina aquecida!");
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(b.inseridas.llm_calls).toBeUndefined();
    expect(b.inseridas.jev_observacoes).toBeUndefined();
    expect(r.motivo).toBe("desligada");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
  });

  it("without credential: Jev is not even called and llm_calls is left without a line", async () => {
    const f = fetchWith({});
    const b = database();
    const r = await conferirAfirmacoes(
      adminFalse(b),
      entry("decidindo", "Temos sim piscina aquecida!"),
      { buscarChave: async () => null, fetchImpl: f.fetchImpl },
    );
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(b.inseridas.llm_calls).toBeUndefined();
    expect(r.motivo).toBe("sem_credencial");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
  });
});

describe("provider failure: the message remains as it is today", () => {
  it("429 → not checked, circuit breaker warned and line in llm_calls with error_code", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: "rate limited" }), {
          status: 429,
          headers: { "retry-after": "60" },
        }),
    );
    const b = database();
    const r = await conferirAfirmacoes(
      adminFalse(b),
      { ...entry("decidindo", "Temos sim piscina aquecida!"), organizationId: ORG_OF_FAILURE },
      { buscarChave: async () => "chave-de-teste", fetchImpl },
    );
    expect(r.veredito).toBe("nao_conferido");
    expect(r.motivo).toBe("falha");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
    const row = (b.inseridas.llm_calls ?? [])[0] as Record<string, unknown>;
    expect(row.error_code).toBe("jev_limite_de_taxa");
    expect(row.status).toBe("erro");
  });
});

describe("the state that leaves for Jev", () => {
  it("is { phrases, evidence } — just the evidence from this turn, without any of the conversation", async () => {
    const f = fetchWith({ claim_0: 0.1, supported_0: 0.1, contradicts_0: 0.1 });
    await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "Abrimos às 8h."),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(f.chamadas).toHaveLength(1);
    const state = f.chamadas[0]!.state as Record<string, unknown>;
    expect(Object.keys(state).sort()).toEqual(["evidencias", "frases"]);
    expect(state.evidencias).toEqual(EVIDENCIAS);
    expect(JSON.stringify(state)).not.toContain(CONTACT);
    expect(JSON.stringify(state)).not.toContain(ORG);
  });

  it("without evidence consulted in the shift, the layer does not run — writes 'not checked'", async () => {
    const f = fetchWith({});
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      { ...entry("decidindo", "Abrimos às 8h."), lerEvidencias: () => [] },
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(f.fetchImpl).not.toHaveBeenCalled();
    expect(r.veredito).toBe("nao_conferido");
    expect(r.motivo).toBe("sem_evidencia");
  });
});

describe("the shape of the chain", () => {
  it("factual_claim runs AFTER F4-01 and F4-02, and the version comes with", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("factual_claim")).toBe(names.indexOf("semantic_promise") + 1);
    expect(names.indexOf("factual_claim")).toBeGreaterThan(names.indexOf("promise"));
    expect(BEFORE_SEND_CHAIN_VERSION).toBe(14);
  });
});

describe("the seam task", () => {
  it("It's new, with a message, and ONLY OBSERVE in this version ('Let it decide' only later)", () => {
    expect(TAREFA_DA_AFIRMACAO_DE_FATO).toMatchObject({
      id: "afirmacao_de_fato",
      primitiva: "noul",
      alcance: "mensagem",
      familia: "novo",
    });
    expect(TAREFA_DA_AFIRMACAO_DE_FATO.soObserva).toBeTruthy();
    expect(TAREFA_DA_AFIRMACAO_DE_FATO.ponto).toBe("afirmacao_de_fato");
  });
});

describe("nothing from the candidate leaks to the log or observation line", () => {
  it("observation only records labels", async () => {
    const b = database();
    await conferirAfirmacoes(
      adminFalse(b),
      entry("decidindo", "Temos sim, piscina aquecida!"),
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.95, supported_0: 0.05, contradicts_0: 0.1 }).fetchImpl },
    );
    const observation = (b.inseridas.jev_observacoes ?? [])[0] as Record<string, unknown>;
    expect(observation.tarefa).toBe("afirmacao_de_fato");
    expect(JSON.stringify(observation)).not.toContain("piscina");
    expect(notices.every(([, ctx]) => !JSON.stringify(ctx).includes("piscina"))).toBe(true);
  });

  it("the veto returns the phrase TO THE MODEL and never to the trace", async () => {
    const phrase = "Temos sim, piscina aquecida!";
    const reason = renderVetoDeAfirmacao("nao_esta_na_base", phrase);
    expect(reason).toContain(phrase);
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", phrase),
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.95, supported_0: 0.05, contradicts_0: 0.1 }).fetchImpl },
    );
    const verdict = factualClaimGate.evaluate(gateContext(r));
    expect(verdict.pass).toBe(false);
    if (verdict.pass) throw new Error("devia vetar");
    expect(verdict.detail).toBeDefined();
    expect(JSON.stringify(verdict.detail)).not.toContain("piscina");
  });
});

describe("the task state decides whether the verdict vetoes", () => {


  const contradicts = { claim_0: 0.9, supported_0: 0.1, contradicts_0: 0.95 };

  it("observing: one 'contradicts' PASS — just write it down", async () => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("observando", "O check-in é a partir das 12h."),
      { ...DEPS, fetchImpl: fetchWith(contradicts).fetchImpl },
    );
    expect(r.veredito).toBe("contradiz");
    expect(r.estado).toBe("observando");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
  });

  it("deciding: the same 'contradicts' VETA", async () => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      entry("decidindo", "O check-in é a partir das 12h."),
      { ...DEPS, fetchImpl: fetchWith(contradicts).fetchImpl },
    );
    expect(r.estado).toBe("decidindo");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(false);
  });
});

describe("the conference runs OUTSIDE the send transaction (#2121)", () => {
  function poolFalse(events: string[]): pg.Pool {
    const client = {
      query: vi.fn(async (sql: string) => {
        const s = String(sql).toLowerCase().trim();
        if (s.includes("pg_advisory_xact_lock")) events.push("lock");
        if (s === "begin") events.push("begin");
        if (s === "commit") events.push("commit");
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    return {
      connect: vi.fn(async () => {
        events.push("connect");
        return client;
      }),
      query: vi.fn().mockResolvedValue({ rows: [{ id: "trace-1" }] }),
    } as unknown as pg.Pool;
  }

  it("When Jev is called, no connection has been taken and no lock is in possession", async () => {
    const events: string[] = [];
    const r = await runBeforeSend({
      pool: poolFalse(events),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      tenantId: "00000000-0000-4000-8000-000000000001",
      leadId: "00000000-0000-4000-8000-000000000002",
      jobId: "00000000-0000-4000-8000-000000000003",
      channelSessionId: "00000000-0000-4000-8000-000000000004",
      body: "O check-in é a partir das 12h.",
      optedOutThisTurn: false,
      crmDailyLimit: null,
      now: new Date("2026-09-17T12:00:00.000Z"),
      rng: () => 0,
      sleep: async () => {},
      gates: [],
      send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),
      conferirAfirmacoes: async () => {
        events.push("conferiu");
        return null;
      },
    });
    expect(r.status).toBe("sent");
    expect(events).toEqual(["conferiu", "connect", "begin", "lock", "commit"]);
  });
});

describe("#2582 — the paraphrase with the price in evidence cannot become vetoed_sem_base", () => {
  const STORE: readonly EvidenciaComercial[] = [
    {
      origem: "catalogo",
      referencia: "doc:peliculas-17pm",
      titulo: "Películas iPhone 17 Pro Max",
      conteudo:
        "- Películas iPhone 17 Pro Max: 3D R$ 79,90 · Flexível R$ 119,90 · Fosca R$ 119,90 · Privace R$ 159,90",
    },
  ];

  function inStore(state: "observando" | "decidindo", candidate: string) {
    return { ...entry(state, candidate), lerEvidencias: () => STORE };
  }


  const JEV_NEGA = { claim_0: 0.95, supported_0: 0.1, contradicts_0: 0.05 };

  it("the agent's phrase with the price of evidence passes — and the observation records 'sent'", async () => {
    const b = database();
    const r = await conferirAfirmacoes(
      adminFalse(b),
      inStore("observando", "Flexível ou fosca: R$ 119,90"),
      { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
    );
    expect(r.veredito).toBe("passa");
    const observation = (b.inseridas.jev_observacoes ?? [])[0] as Record<string, unknown>;
    expect(observation.rotulo_jev).toBe("enviado");
  });

  it("in deciding the same sentence DO NOT veto — the gate lets it pass", async () => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      inStore("decidindo", "Flexível ou fosca: R$ 119,90"),
      { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
    );
    expect(r.veredito).toBe("passa");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(true);
  });

  it("number/currency normalization: '119.90' and 'R$ 119.90' match the 'R$ 119.90' in the evidence", async () => {
    for (const phrase of [
      "Flexível ou fosca: 119.90",
      "Flexível ou fosca: 119,90",
      "Flexível ou fosca: R$ 119.90",
    ]) {
      const r = await conferirAfirmacoes(
        adminFalse(database()),
        inStore("observando", phrase),
        { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
      );
      expect(`${phrase} → ${r.veredito}`).toBe(`${phrase} → passa`);
    }
  });

  it("the three issue bubbles pass despite the low price support", async () => {
    const candidate = [
      "A película para iPhone 17 Pro Max sai, como referência:",
      "3D: R$ 79,90 / Flexível ou fosca: R$ 119,90 / Privace: R$ 159,90",
      "Trabalhamos com esses modelos, mas preciso confirmar a disponibilidade com a loja.",
    ].join("\n");
    const f = fetchWith({
      claim_0: 0.9, supported_0: 0.9, contradicts_0: 0.05,

      claim_1: 0.95, supported_1: 0.05, contradicts_1: 0.05,
      claim_2: 0.85, supported_2: 0.9, contradicts_2: 0.05,
    });
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      inStore("observando", candidate),
      { ...DEPS, fetchImpl: f.fetchImpl },
    );
    expect(r.veredito).toBe("passa");
  });

  it("REGRESSION: price that doesn't exist anywhere remains vetoed_sem_base", async () => {
    const b = database();
    const r = await conferirAfirmacoes(
      adminFalse(b),
      inStore("decidindo", "Flexível ou fosca: R$ 899,90"),
      { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
    );
    expect(r.veredito).toBe("nao_esta_na_base");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(false);
    const observation = (b.inseridas.jev_observacoes ?? [])[0] as Record<string, unknown>;
    expect(observation.rotulo_jev).toBe("vetado_sem_base");
  });

  it("REGRESSION: one of the items does not have THAT price in the evidence → remains vetoed", async () => {

    const r = await conferirAfirmacoes(
      adminFalse(database()),
      inStore("decidindo", "Flexível ou privace: R$ 119,90"),
      { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
    );
    expect(r.veredito).toBe("nao_esta_na_base");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(false);
  });


  it.each([

    ["preço de outro item", "3D: R$ 119,90"],

    ["preço sem item", "Sai por R$ 119,90"],
    ["percentual sem item", "Tem 17% de desconto"],

    ["fato extra depois do preço", "Flexível sai por R$ 119,90 e tem frete grátis"],
    ["valor que só contém o da base", "Flexível: R$ 1.199,00"],
    ["valor que só se parece com o da base", "Flexível: R$ 11,99"],
    ["parcela que não está na base", "Flexível em 12x de R$ 9,99"],
  ])("REGRESSION: %s remains vetoed (%s)", async (caseValue, phrase) => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      inStore("decidindo", phrase),
      { ...DEPS, fetchImpl: fetchWith(JEV_NEGA).fetchImpl },
    );
    expect(`${phrase} → ${r.veredito}`).toBe(`${phrase} → nao_esta_na_base`);
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(false);
  });

  it("REGRESSION: sentence without any number does not gain corroboration — remains vetoed", async () => {
    const r = await conferirAfirmacoes(
      adminFalse(database()),
      inStore("decidindo", "Temos sim, piscina aquecida!"),
      { ...DEPS, fetchImpl: fetchWith({ claim_0: 0.95, supported_0: 0.05, contradicts_0: 0.1 }).fetchImpl },
    );
    expect(r.veredito).toBe("nao_esta_na_base");
    expect(factualClaimGate.evaluate(gateContext(r)).pass).toBe(false);
  });
});
