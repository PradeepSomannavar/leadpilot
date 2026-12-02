import { describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  degrauUmCobre,
  extrairNumeros,
  valorDitoLiteralmente,
} from "@/lib/ai/decisao/campo-do-negocio";
import { CONFERENCIA_DE_CAMPO } from "@/lib/ai/decisao/tarefas";
import {
  conferirCamposPersonalizados,
  mensagensPendentesDoTurno,
  origemEhAgenteDeIa,
} from "@/lib/mcp/conferencia-de-campos";
import type { McpContext } from "@/lib/mcp/types";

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
const CONTACT = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";


const DECIDING = {
  jev: {
    ligado: true,
    modo: "decide",
    aceite: {
      em: "2026-09-01T12:00:00.000Z",
      por: "22222222-2222-4222-8222-222222222222",
      alcance: "conversa",
    },
    tarefas: { campo_do_negocio: { estado: "decidindo" } },
  },
};

interface FalseDatabase {
  inseridas: Record<string, unknown[]>;
  lidas: string[];
  settings: unknown;
  conversa: string | null;
  mensagens: Array<{ direction: string; body: string | null; created_at: string }>;
  pipelineSettings: unknown;
}

function databaseFalse(f: FalseDatabase): SupabaseClient {
  const rowOf = (table: string, target: Record<string, unknown>): unknown => {
    if (table === "organizations") return f.settings === null ? null : { settings: f.settings };
    if (table === "crm_leads") return { pipeline_id: "pipe-1" };
    if (table === "crm_pipelines") return { settings: f.pipelineSettings };
    if (table === "conversations") return f.conversa === null ? null : { id: f.conversa };
    void target;
    return null;
  };
  const ofValue = (table: string) => {
    const target: Record<string, unknown> = {};
    const c: Record<string, unknown> = {};
    c.select = () => c;
    c.eq = (key: string, value: unknown) => {
      target[key] = value;
      return c;
    };


    let decrescente = false;
    let limit = 1000;
    c.order = (column: string, options?: { ascending?: boolean }) => {
      decrescente = options?.ascending === false;
      return c;
    };
    c.limit = (n: number) => {
      limit = n;
      return c;
    };
    c.maybeSingle = async () => ({ data: rowOf(table, target), error: null });
    c.insert = (rows: unknown) => {
      const list = Array.isArray(rows) ? rows : [rows];
      f.inseridas[table] = [...(f.inseridas[table] ?? []), ...list];
      return Promise.resolve({ data: null, error: null });
    };
    c.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({
        data:
          table === "messages"
            ? (decrescente ? [...f.mensagens].reverse() : f.mensagens).slice(0, limit)
            : [rowOf(table, target)].filter(Boolean),
        error: null,
      }).then(ok, bad);
    return c;
  };
  return {
    from: (table: string) => {
      f.lidas.push(table);
      return ofValue(table);
    },
  } as unknown as SupabaseClient;
}

function ctxDoAgent(database: SupabaseClient, extra: Partial<McpContext> = {}): McpContext {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: "agent-1", agent_id: "agent-1", role: "ai_operator", api_token_id: "tok" },
    apiTokenId: "tok",
    requestId: "req-1",
    supabase: database,
    contatoDoTurno: CONTACT,
    ...extra,
  } as unknown as McpContext;
}

interface ResponsesJev {
  respostas: Record<string, number>;
  chamadas: Array<{ state: unknown; questions: string[] }>;
  falha?: Response;
}

function jev(r: ResponsesJev): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    if (r.falha) return r.falha;
    const bodyLocal = JSON.parse(String(init?.body ?? "{}")) as { state?: unknown; questions?: Record<string, unknown> };
    r.chamadas.push({ state: bodyLocal.state, questions: Object.keys(bodyLocal.questions ?? {}) });
    const answers: Record<string, unknown> = {};
    for (const id of Object.keys(bodyLocal.questions ?? {})) {
      answers[id] = { type: "noul", noul: r.respostas[id] ?? 0.99 };
    }
    return new Response(
      JSON.stringify({ model: "jev-1.13.0", answers, usage: { input_tokens: 12, output_tokens: 0 } }),
      { status: 200 },
    );
  }) as typeof fetch;
}

const KEY = { buscarChave: () => Promise.resolve("chave-teste") };

async function shift(
  messages: string[],
  fields: Record<string, unknown>,
  r: ResponsesJev,
  config: unknown = DECIDING,
): Promise<{ resultado: Awaited<ReturnType<typeof conferirCamposPersonalizados>>; f: FalseDatabase }> {
  const f: FalseDatabase = {
    inseridas: {},
    lidas: [],
    settings: config,
    conversa: "55555555-5555-4555-8555-555555555555",
    mensagens: messages.map((body, i) => ({
      direction: "inbound",
      body,
      created_at: `2026-09-01T10:0${i}:00.000Z`,
    })),
    pipelineSettings: { fields: [{ key: "quartos", label: "Bedrooms", type: "number" }] },
  };
  const result = await conferirCamposPersonalizados(ctxDoAgent(databaseFalse(f)), { leadId: LEAD }, fields, {
    ...KEY,
    fetchImpl: jev(r),
  });
  return { resultado: result, f };
}

describe("ratchet by origin — screen, third-party API and automation check nothing", () => {
  it("the origin of the AI agent is the shift role AND the shift contact", () => {
    const f: FalseDatabase = { inseridas: {}, lidas: [], settings: DECIDING, conversa: null, mensagens: [], pipelineSettings: null };
    databaseFalse(f);
    expect(origemEhAgenteDeIa({ role: "ai_operator", contatoDoTurno: CONTACT })).toBe(true);
    expect(origemEhAgenteDeIa({ role: "manager", contatoDoTurno: CONTACT })).toBe(false);
    expect(origemEhAgenteDeIa({ role: "ai_operator" })).toBe(false);
    expect(origemEhAgenteDeIa({ role: "admin" })).toBe(false);
    expect(f.lidas).toEqual([]);
  });

  it("without the right origin there is no conference, no bank reading", async () => {
    const f: FalseDatabase = {
      inseridas: {},
      lidas: [],
      settings: DECIDING,
      conversa: "55555555-5555-4555-8555-555555555555",
      mensagens: [{ direction: "inbound", body: "procuro algo pequeno", created_at: "2026-09-01T10:00:00.000Z" }],
      pipelineSettings: null,
    };
    const r = await conferirCamposPersonalizados(
      ctxDoAgent(databaseFalse(f), { role: "manager" }),
      { leadId: LEAD },
      { quartos: 1 },
      { ...KEY, fetchImpl: jev({ respostas: {}, chamadas: [] }) },
    );
    expect(r.estado).toBe("nao_conferida");
    expect(r.recusados).toEqual([]);
    expect(r.custom_fields).toBeUndefined();
    expect(f.lidas).toEqual([]);
  });

  it("without custom_fields nothing changes", async () => {
    const f: FalseDatabase = { inseridas: {}, lidas: [], settings: DECIDING, conversa: null, mensagens: [], pipelineSettings: null };
    const r = await conferirCamposPersonalizados(ctxDoAgent(databaseFalse(f)), { leadId: LEAD }, undefined);
    expect(r.estado).toBe("nao_conferida");
    expect(f.lidas).toEqual([]);
  });
});

describe("the four examples from the issue, in deciding", () => {
  it("«I'm looking for something small for me and my dog» → rooms: 1 returned with teaching", async () => {
    const r: ResponsesJev = { respostas: { dito_quartos: 0.2, contrario_quartos: 0.1 }, chamadas: [] };
    const { resultado: result } = await shift(["procuro algo pequeno pra mim e meu cachorro"], { quartos: 1 }, r);
    expect(result.custom_fields).toEqual({});
    expect(result.recusados).toHaveLength(1);
    expect(result.recusados[0]?.motivo).toBe("cliente_nao_disse");
    expect(result.recusados[0]?.mensagem).toContain("The customer didn't say Bedrooms = 1 in this turn's messages; don't save it on your own — if you need this data, ask them.");
    expect(result.recusados[0]?.mensagem).toContain("Bedrooms");
    expect(r.chamadas).toHaveLength(1);
  });

  it("«I live in Asa Norte but I want to leave here» → neighborhood returned as contrary", async () => {
    const r: ResponsesJev = { respostas: { dito_bairro: 0.95, contrario_bairro: 0.9 }, chamadas: [] };
    const { resultado: result } = await shift(["moro na Asa Norte mas quero sair daqui"], { bairro: "Asa Norte" }, r);
    expect(result.custom_fields).toEqual({});
    expect(result.recusados[0]?.motivo).toBe("cliente_disse_o_contrario");
  });

  it("«up to around 2 thousand per month» → budget_max: 2000 recorded on step 1, WITHOUT call", async () => {
    const r: ResponsesJev = { respostas: {}, chamadas: [] };
    const { resultado: result } = await shift(["até uns 2 mil por mês"], { orcamento_max: 2000 }, r);
    expect(result.custom_fields).toEqual({ orcamento_max: 2000 });
    expect(result.recusados).toEqual([]);
    expect(r.chamadas).toHaveLength(0);
  });

  it("«2-bedroom apartment» → property_type and recorded rooms", async () => {
    const r: ResponsesJev = { respostas: { dito_tipo_imovel: 0.96, contrario_tipo_imovel: 0.02 }, chamadas: [] };
    const { resultado: result } = await shift(
      ["apartamento de 2 quartos"],
      { tipo_imovel: "apartamento", quartos: 2 },
      r,
    );
    expect(result.custom_fields).toEqual({ tipo_imovel: "apartamento", quartos: 2 });
    expect(result.recusados).toEqual([]);


    expect(r.chamadas).toHaveLength(1);
    expect(r.chamadas[0]?.questions).toEqual(["dito_tipo_imovel", "contrario_tipo_imovel"]);
  });
});

describe("in CREATION (crm_create_lead, #2302) — the funnel comes from the argument, not the business", () => {
  it("with pipelineId reads the funnel labels WITHOUT reading crm_leads, and checks the same", async () => {
    const f: FalseDatabase = {
      inseridas: {},
      lidas: [],
      settings: DECIDING,
      conversa: "55555555-5555-4555-8555-555555555555",
      mensagens: [{ direction: "inbound", body: "procuro algo pequeno", created_at: "2026-09-01T10:00:00.000Z" }],
      pipelineSettings: { fields: [{ key: "quartos", label: "Bedrooms", type: "number" }] },
    };
    const r: ResponsesJev = { respostas: { dito_quartos: 0.2, contrario_quartos: 0.1 }, chamadas: [] };
    const result = await conferirCamposPersonalizados(
      ctxDoAgent(databaseFalse(f)),
      { pipelineId: "66666666-6666-4666-8666-666666666666" },
      { quartos: 1 },
      { ...KEY, fetchImpl: jev(r) },
    );
    expect(result.custom_fields).toEqual({});
    expect(result.recusados[0]?.mensagem).toContain("Bedrooms");
    expect(f.lidas).toContain("crm_pipelines");
    expect(f.lidas).not.toContain("crm_leads");
  });
});

describe("fail-open — task turned off, without credentials or provider out writes as today", () => {
  it("task off: records, does not read the conversation and does not call Jev", async () => {
    const r: ResponsesJev = { respostas: {}, chamadas: [] };
    const { resultado: result, f } = await shift(
      ["procuro algo pequeno"],
      { quartos: 1 },
      r,
      { jev: { ligado: false } },
    );

    expect(result.custom_fields).toBeUndefined();
    expect(result.estado).toBe("desligada");
    expect(f.lidas).toEqual(["organizations", "crm_leads", "crm_pipelines"]);
    expect(f.lidas).not.toContain("conversations");
    expect(f.lidas).not.toContain("messages");
    expect(r.chamadas).toHaveLength(0);
  });

  it("without credential: writes and logs error_code in llm_calls", async () => {
    const f: FalseDatabase = {
      inseridas: {},
      lidas: [],
      settings: DECIDING,
      conversa: "55555555-5555-4555-8555-555555555555",
      mensagens: [{ direction: "inbound", body: "procuro algo pequeno", created_at: "2026-09-01T10:00:00.000Z" }],
      pipelineSettings: null,
    };
    const r = await conferirCamposPersonalizados(ctxDoAgent(databaseFalse(f)), { leadId: LEAD }, { quartos: 1 }, {
      buscarChave: () => Promise.resolve(null),
      fetchImpl: jev({ respostas: {}, chamadas: [] }),
    });
    expect(r.custom_fields).toEqual({ quartos: 1 });
    expect(r.error_code).toBe("jev_sem_credencial");
    const failures = (f.inseridas.llm_calls ?? []) as Array<Record<string, unknown>>;
    expect(failures[0]?.error_code).toBe("jev_sem_credencial");
    expect(failures[0]?.status).toBe("erro");
  });

  it("provider failing: writes and logs error_code in llm_calls", async () => {
    const r: ResponsesJev = {
      respostas: {},
      chamadas: [],
      falha: new Response("{}", { status: 500 }),
    };
    const { resultado: result, f } = await shift(["procuro algo pequeno"], { quartos: 1 }, r);
    expect(result.custom_fields).toEqual({ quartos: 1 });
    expect(result.error_code).toBe("jev_provedor_indisponivel");
    const failures = (f.inseridas.llm_calls ?? []) as Array<Record<string, unknown>>;
    expect(failures[0]?.error_code).toBe("jev_provedor_indisponivel");
  });
});

describe("observing — always records and records only the pair of labels", () => {
  it("what Jev would have returned becomes a line in jev_observacoes, with no value and no text", async () => {
    const observing = {
      jev: {
        ligado: true,
        modo: "observacao",
        aceite: { em: "2026-09-01T12:00:00.000Z", por: "22222222-2222-4222-8222-222222222222", alcance: "conversa" },
        tarefas: { campo_do_negocio: { estado: "observando" } },
      },
    };
    const r: ResponsesJev = { respostas: { dito_quartos: 0.2, contrario_quartos: 0.1 }, chamadas: [] };
    const { resultado: result, f } = await shift(["procuro algo pequeno pra mim"], { quartos: 1 }, r, observing);

    expect(result.custom_fields).toEqual({ quartos: 1 });
    expect(result.recusados).toEqual([]);
    const rows = (f.inseridas.jev_observacoes ?? []) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.rotulo_jev).toBe("cliente_nao_disse");
    expect(rows[0]?.rotulo_atual).toBe("gravado");
    expect(rows[0]?.estado).toBe("observando");
    expect(rows[0]?.conversation_id).toBe("55555555-5555-4555-8555-555555555555");
  });
});

describe("privacy — neither the field value nor the customer text leaves here", () => {
  it("jev_observacoes and the logs do not carry the value or the client phrase", async () => {
    const phrase = "moro na Asa Norte mas quero sair daqui";
    const r: ResponsesJev = { respostas: { dito_bairro: 0.95, contrario_bairro: 0.9 }, chamadas: [] };
    const { resultado: result, f } = await shift([phrase], { bairro: "Asa Norte" }, r);
    expect(result.recusados).toHaveLength(1);


    const everything = JSON.stringify({ inseridas: f.inseridas, avisos: notices });
    expect(everything).not.toContain("Asa Norte");
    expect(everything).not.toContain("quer sair daqui");

    expect(String(r.chamadas[0]?.state)).toContain("Asa Norte");
  });
});

describe("step 1 — standardization in code, without network", () => {
  it("«2 thousand», «2,000» and 2000 are the same number; «R$ 2,000.00» same", () => {
    expect(extrairNumeros("até uns 2 mil por mês")).toContain(2000);
    expect(extrairNumeros("R$ 2.000,00")).toContain(2000);
    expect(extrairNumeros("2 quartos")).toContain(2);
    expect(extrairNumeros("2.000,50")).toContain(2000.5);
  });

  it("only number, date, email and money go on step 1", () => {
    expect(degrauUmCobre(2000)).toBe(true);
    expect(degrauUmCobre("2.000,00")).toBe(true);
    expect(degrauUmCobre("2026-10-05")).toBe(true);
    expect(degrauUmCobre("cliente@exemplo.com")).toBe(true);
    expect(degrauUmCobre("Asa Norte")).toBe(false);
    expect(degrauUmCobre("apartamento")).toBe(false);
  });

  it("date and email appear in whatever format the customer wrote", () => {
    expect(valorDitoLiteralmente("2026-10-05", ["nasci em 05/10/1990"])).toBe(false);
    expect(valorDitoLiteralmente("2026-10-05", ["a entrega é em 05/10/2026"])).toBe(true);
    expect(valorDitoLiteralmente("cliente@Exemplo.com", ["meu email é cliente@exemplo.com"])).toBe(true);
    expect(valorDitoLiteralmente(2000, ["até uns 2 mil por mês"])).toBe(true);
    expect(valorDitoLiteralmente(2000, ["quero apartamento de 2 quartos"])).toBe(false);
  });
});

describe("the shift messages — the Conversator before the response, the Operator after it", () => {
  const CONVERSATION = "55555555-5555-4555-8555-555555555555";
  const msg = (direction: string, body: string, minute: number) => ({
    direction,
    body,
    created_at: `2026-09-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
  });
  const pending = async (messages: FalseDatabase["mensagens"]) => {
    const f: FalseDatabase = { inseridas: {}, lidas: [], settings: DECIDING, conversa: CONVERSATION, mensagens: messages, pipelineSettings: null };
    return (await mensagensPendentesDoTurno(ctxDoAgent(databaseFalse(f)))).mensagens;
  };
  const history = [
    msg("inbound", "oi, quero alugar", 0),
    msg("outbound", "claro! quantos quartos?", 1),
    msg("inbound", "procuro algo pequeno", 2),
    msg("inbound", "pra mim e meu cachorro", 3),
  ];

  it("Conversational, before responding: the customer's block after the previous response", async () => {
    expect(await pending(history)).toEqual(["procuro algo pequeno", "pra mim e meu cachorro"]);
  });

  it("Operator, with this turn's response already sent: the SAME block, not empty list", async () => {
    const after = [...history, msg("outbound", "anotado!", 4), msg("outbound", "vou ver opções", 5)];
    expect(await pending(after)).toEqual(["procuro algo pequeno", "pra mim e meu cachorro"]);
  });

  it("ZIP code and telephone number with a hyphen arrive as the customer entered; CPF remains masked", async () => {
    expect(
      await pending([
        msg("outbound", "qual o seu cep?", 0),
        msg("inbound", "meu cep é 01310-100", 1),
        msg("inbound", "zap +55-11-98765-4321", 2),
        msg("inbound", "cpf 123.456.789-09", 3),
      ]),
    ).toEqual(["meu cep é 01310-100", "zap +55-11-98765-4321", "cpf [CPF]"]);
  });

  it("long conversation (more than PostgREST's 1000 lines): reads the most recent ones, never the ones from the beginning", async () => {
    const long = [
      ...Array.from({ length: 1100 }, (_, i) => msg(i % 2 === 0 ? "inbound" : "outbound", `antiga ${i}`, i % 60)),
      ...history.map((m, i) => ({ ...m, created_at: `2026-09-02T10:0${i}:00.000Z` })),
    ];
    expect(await pending(long)).toEqual(["procuro algo pequeno", "pra mim e meu cachorro"]);
  });
});

describe("cost — the successful call appears in AI Usage", () => {
  it("deciding: a `ok` line in llm_calls with `jev` tokens, model and origin", async () => {
    const r: ResponsesJev = { respostas: { dito_quartos: 0.2, contrario_quartos: 0.1 }, chamadas: [] };
    const { f } = await shift(["procuro algo pequeno"], { quartos: 1 }, r);
    expect(f.inseridas.llm_calls).toEqual([
      expect.objectContaining({
        purpose: CONFERENCIA_DE_CAMPO.purpose,
        status: "ok",
        model: "typesafe/jev-1.13.0",
        input_tokens: 12,
        output_tokens: 0,
        origem_da_escolha: "jev",
        contact_id: CONTACT,
        agent_id: "agent-1",
      }),
    ]);
  });

  it("step 1 solved everything: no calls, no cost lines", async () => {
    const r: ResponsesJev = { respostas: {}, chamadas: [] };
    const { f } = await shift(["até uns 2 mil por mês"], { orcamento_max: 2000 }, r);
    expect(f.inseridas.llm_calls).toBeUndefined();
  });
});
