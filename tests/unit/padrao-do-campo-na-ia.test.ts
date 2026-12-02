import { describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { conferirCamposPersonalizados } from "@/lib/mcp/conferencia-de-campos";
import type { McpContext } from "@/lib/mcp/types";

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";

const MESSAGE_DO_FIELD = "Use só números separados por vírgula, ex.: 2,9";

const FIELD_IDADES = {
  key: "idades",
  label: "Idades das crianças",
  type: "text",
  padrao: "^\\d{1,2}(,\\d{1,2})*$",
  mensagem_padrao: MESSAGE_DO_FIELD,
};


const DISABLED = { jev: { ligado: false } };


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

interface Options {
  pipelineSettings: unknown;
  config?: unknown;
  mensagens?: Array<{ direction: string; body: string | null; created_at: string }>;
}

function databaseFalse(options: Options): { cliente: SupabaseClient; lidas: string[] } {
  const read: string[] = [];
  const conversation = "55555555-5555-4555-8555-555555555555";
  const messages = options.mensagens ?? [
    {
      direction: "inbound",
      body: "minha filha tem 2 anos",
      created_at: "2026-09-01T10:00:00.000Z",
    },
  ];

  const rowOf = (table: string): unknown => {
    if (table === "organizations")
      return options.config === null ? null : { settings: options.config ?? DISABLED };
    if (table === "crm_leads") return { pipeline_id: "pipe-1" };
    if (table === "crm_pipelines") return { settings: options.pipelineSettings };
    if (table === "conversations") return { id: conversation };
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
    c.order = (column: string, o?: { ascending?: boolean }) => {
      decrescente = o?.ascending === false;
      return c;
    };
    c.limit = (n: number) => {
      limit = n;
      return c;
    };
    c.maybeSingle = async () => ({ data: rowOf(table), error: null });
    c.insert = async () => ({ data: null, error: null });
    c.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve({
        data:
          table === "messages"
            ? (decrescente ? [...messages].reverse() : messages).slice(0, limit)
            : [rowOf(table)].filter(Boolean),
        error: null,
      }).then(ok, bad);
    return c;
  };

  const customer = {
    from: (table: string) => {
      read.push(table);
      return ofValue(table);
    },
  } as unknown as SupabaseClient;

  return { cliente: customer, lidas: read };
}

function ctxDoAgent(customer: SupabaseClient, extra: Partial<McpContext> = {}): McpContext {
  return {
    organizationId: ORG,
    role: "ai_operator",
    actor: {
      type: "ai_agent",
      id: "agent-1",
      agent_id: "agent-1",
      role: "ai_operator",
      api_token_id: "tok",
    },
    apiTokenId: "tok",
    requestId: "req-1",
    supabase: customer,
    contatoDoTurno: CONTACT,
    ...extra,
  } as unknown as McpContext;
}

function deps() {
  const fetchImpl = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          model: "jev-1.13.0",
          answers: {},
          usage: { input_tokens: 1, output_tokens: 0 },
        }),
        {
          status: 200,
        },
      ),
  );
  return { fetchImpl, buscarChave: () => Promise.resolve("chave-teste") };
}

async function write(
  fields: Record<string, unknown>,
  options: Options,
  context: Partial<McpContext> = {},
) {
  const { cliente: customer } = databaseFalse(options);
  const d = deps();
  const result = await conferirCamposPersonalizados(
    ctxDoAgent(customer, context),
    { leadId: LEAD },
    fields,
    d,
  );
  return { resultado: result, jev: d.fetchImpl };
}

describe("AI does not record out of pattern — even when conferencing is turned off", () => {
  it("the crooked field leaves the writing and returns as a TEACHING ERROR asking to ask again", async () => {
    const { resultado: result, jev } = await write(
      { idades: "dois", bairro: "Asa Norte" },
      {
        pipelineSettings: { fields: [FIELD_IDADES] },
        config: DISABLED,
      },
    );


    expect(result.custom_fields).toEqual({ bairro: "Asa Norte" });
    expect(result.recusados).toHaveLength(1);
    expect(result.recusados[0]).toMatchObject({ campo: "idades", motivo: "fora_do_padrao" });

    expect(result.recusados[0]?.mensagem).toContain(MESSAGE_DO_FIELD);
    expect(result.recusados[0]?.mensagem).toContain("ask the person again, quoting the instruction above, and only save what they answer.");

    expect(jev).not.toHaveBeenCalled();
  });

  it("the value that matches follows today's flow, without any refusal", async () => {
    const { resultado: result, jev } = await write(
      { idades: "2,9" },
      {
        pipelineSettings: { fields: [FIELD_IDADES] },
        config: DISABLED,
      },
    );

    expect(result.custom_fields).toBeUndefined();
    expect(result.recusados).toEqual([]);
    expect(jev).not.toHaveBeenCalled();
  });

  it("without `padrao` in the field, the AI writes what it wrote — the usual", async () => {
    const { resultado: result } = await write(
      { idades: "dois e meio" },
      {
        pipelineSettings: { fields: [{ key: "idades", label: "Idades", type: "text" }] },
        config: DISABLED,
      },
    );

    expect(result.custom_fields).toBeUndefined();
    expect(result.recusados).toEqual([]);
  });
});

describe("invalid regex configured — AI does not write anything to the key and warns", () => {
  it("reason `padrao_invalido`, with broken configuration phrase", async () => {
    const { resultado: result } = await write(
      { idades: "2,9" },
      {
        pipelineSettings: { fields: [{ ...FIELD_IDADES, padrao: "^\\d{1,2(" }] },
        config: DISABLED,
      },
    );

    expect(result.custom_fields).toEqual({});
    expect(result.recusados).toHaveLength(1);
    expect(result.recusados[0]?.motivo).toBe("padrao_invalido");
    expect(result.recusados[0]?.mensagem).toContain("invalid");
    expect(result.recusados[0]?.mensagem).toContain("Idades das crianças");
  });
});

describe("with conferencing ON, the pattern decides BEFORE Jev", () => {
  it("there is nothing left to ask: Jev is not called and the field returns refused", async () => {
    const { resultado: result, jev } = await write(
      { idades: "dois" },
      {
        pipelineSettings: { fields: [FIELD_IDADES] },
        config: DECIDING,
      },
    );

    expect(result.custom_fields).toEqual({});
    expect(result.recusados).toHaveLength(1);
    expect(result.recusados[0]?.motivo).toBe("fora_do_padrao");
    expect(jev).not.toHaveBeenCalled();
  });

  it("what does NOT have a standard continues to go through the usual conference", async () => {
    const { resultado: result, jev } = await write(
      { bairro: "Asa Norte" },
      {
        pipelineSettings: { fields: [FIELD_IDADES] },
        config: DECIDING,
      },
    );



    expect(jev).toHaveBeenCalled();
    expect(result.custom_fields).toEqual({ bairro: "Asa Norte" });
    expect(result.recusados).toEqual([]);
  });
});

describe("the ratchet by origin remains valid", () => {
  it("third-party screen and API do not undergo any default denial", async () => {
    const { resultado: result } = await write(
      { idades: "dois" },
      { pipelineSettings: { fields: [FIELD_IDADES] }, config: DISABLED },
      { role: "manager" },
    );

    expect(result.estado).toBe("nao_conferida");
    expect(result.recusados).toEqual([]);
    expect(result.custom_fields).toBeUndefined();
  });
});
