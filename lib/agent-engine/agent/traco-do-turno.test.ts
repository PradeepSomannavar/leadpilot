import { describe, expect, it, vi } from "vitest";
import {
  criarColetorDeFerramentas,
  envolverFerramentasComTraco,
  montarTracoDoTurno,
  LIMITE_DE_FERRAMENTAS,
  LIMITE_DO_ERRO,
  type EntradaDoTraco,
} from "./traco-do-turno";
import type { ToolSet } from "../edge/llm/run-model-call";


function clockOfFake(): () => number {
  let t = 0;
  return () => {
    t += 5;
    return t;
  };
}

function tool(execute: (input: unknown, options: unknown) => unknown) {
  return { description: "teste", parameters: {}, execute };
}

describe("criarColetorDeFerramentas", () => {
  it("stores call state, error and rounded duration", () => {
    const collector = criarColetorDeFerramentas();
    collector.registrar({ nome: "search_knowledge", estado: "ok", erro: null, duracao_ms: 12.4 });

    expect(collector.listar()).toEqual([
      { nome: "search_knowledge", estado: "ok", erro: null, duracao_ms: 12 },
    ]);
    expect(collector.truncado()).toBe(false);
  });

  it("truncates error text at the cap instead of storing the entire stack", () => {
    const collectorLocal = criarColetorDeFerramentas({ limiteDoErro: 10 });
    collectorLocal.registrar({ nome: "x", estado: "falhou", erro: "a".repeat(50), duracao_ms: 1 });

    expect(collectorLocal.listar()[0]?.erro).toBe("a".repeat(10));
  });

  it("reports truncation when the turn exceeds the call cap", () => {
    const collectorLocal2 = criarColetorDeFerramentas({ limite: 2 });
    for (let i = 0; i < 5; i++) {
      collectorLocal2.registrar({ nome: `t${i}`, estado: "ok", erro: null, duracao_ms: 1 });
    }

    expect(collectorLocal2.listar()).toHaveLength(2);
    expect(collectorLocal2.truncado()).toBe(true);
  });

  it("returns a copy; trace readers cannot modify collected turn data", () => {
    const collectorLocal3 = criarColetorDeFerramentas();
    collectorLocal3.registrar({ nome: "x", estado: "ok", erro: null, duracao_ms: 1 });
    collectorLocal3.listar().push({ nome: "injetada", estado: "ok", erro: null, duracao_ms: 1 });

    expect(collectorLocal3.listar()).toHaveLength(1);
  });
});

describe("envolverFerramentasComTraco", () => {
  it("no collector returns the SAME object; traceless turns incur no cost", () => {
    const tools = { get_lead_context: tool(() => ({ ok: true })) } as unknown as ToolSet;

    expect(envolverFerramentasComTraco(tools, undefined)).toBe(tools);
  });

  it("records successful calls and returns the SAME result", async () => {
    const result = { ok: true, dados: 42 };
    const tools = { get_lead_context: tool(() => result) } as unknown as ToolSet;
    const collectorLocal4 = criarColetorDeFerramentas();
    const involved = envolverFerramentasComTraco(tools, collectorLocal4, clockOfFake());

    const returned = await (involved.get_lead_context as { execute: (input: unknown, options: unknown) => unknown }).execute({}, {});

    expect(returned).toBe(result);
    expect(collectorLocal4.listar()).toEqual([
      { nome: "get_lead_context", estado: "ok", erro: null, duracao_ms: 5 },
    ]);
  });

  it("classifies `{ ok: false }` as failure and stores the error message", async () => {
    const tools = {
      send_message: tool(() => ({ ok: false, error: { code: "x", message: "sem canal" } })),
    } as unknown as ToolSet;
    const collectorLocal5 = criarColetorDeFerramentas();
    const involvedLocal = envolverFerramentasComTraco(tools, collectorLocal5, clockOfFake());

    await (involvedLocal.send_message as { execute: (input: unknown, options: unknown) => unknown }).execute({}, {});

    expect(collectorLocal5.listar()[0]).toMatchObject({
      nome: "send_message",
      estado: "falhou",
      erro: "sem canal",
    });
  });

  it("classifies breaker blocks as `bloqueada`; the tool itself did not fail", async () => {
    const tools = {
      search_knowledge: tool(() => ({
        ok: false,
        error: { code: "circuit_breaker_same_tool", message: "desativada neste turno" },
      })),
    } as unknown as ToolSet;
    const collectorLocal6 = criarColetorDeFerramentas();
    const involvedLocal2 = envolverFerramentasComTraco(tools, collectorLocal6, clockOfFake());

    await (involvedLocal2.search_knowledge as { execute: (input: unknown, options: unknown) => unknown }).execute({}, {});

    expect(collectorLocal6.listar()[0]?.estado).toBe("bloqueada");
  });

  it("records exceptions and RETHROWS the same error; observation does not swallow failure", async () => {
    const errorLocal = new Error("banco fora");
    const tools = {
      get_lead_context: tool(() => {
        throw errorLocal;
      }),
    } as unknown as ToolSet;
    const collectorLocal7 = criarColetorDeFerramentas();
    const involvedLocal3 = envolverFerramentasComTraco(tools, collectorLocal7, clockOfFake());

    await expect(
      (involvedLocal3.get_lead_context as { execute: (input: unknown, options: unknown) => unknown }).execute({}, {}),
    ).rejects.toBe(errorLocal);
    expect(collectorLocal7.listar()[0]).toMatchObject({
      nome: "get_lead_context",
      estado: "falhou",
      erro: "banco fora",
    });
  });

  it("passes tools without execute unchanged; nothing to observe", () => {
    const def = { description: "sem execute", parameters: {} };
    const tools = { estatica: def } as unknown as ToolSet;
    const collectorLocal8 = criarColetorDeFerramentas();
    const involvedLocal4 = envolverFerramentasComTraco(tools, collectorLocal8, clockOfFake());

    expect(involvedLocal4.estatica).toBe(def);
  });

  it("does not count calls to tools absent from the run; state is per turn", async () => {
    const tools = {
      a: tool(() => ({ ok: true })),
      b: tool(() => ({ ok: true })),
    } as unknown as ToolSet;
    const collectorLocal9 = criarColetorDeFerramentas();
    const involvedLocal5 = envolverFerramentasComTraco(tools, collectorLocal9, clockOfFake());

    await (involvedLocal5.a as { execute: (input: unknown, options: unknown) => unknown }).execute({}, {});

    expect(collectorLocal9.listar().map((c) => c.nome)).toEqual(["a"]);
  });
});

describe("montarTracoDoTurno", () => {
  const base: EntradaDoTraco = {
    organizationId: "org-1",
    jobId: "job-1",
    previewRunId: null,
    conversationId: "conv-1",
    contactId: "lead-1",
    agentId: "agent-1",
    agentVersionId: "ver-1",
    isDryRun: false,
    status: "completed",
    abortReason: null,
    errorCode: null,
    errorMessage: null,
    provider: "openai",
    model: "gpt-x",
    messagesSent: 2,
    historicoMensagens: 12,
    knowledgeSourceIds: ["fonte-1"],
    ferramentas: [],
  };

  it("copies input to the database row using column names", () => {
    const row = montarTracoDoTurno(base);

    expect(row).toMatchObject({
      organization_id: "org-1",
      job_id: "job-1",
      is_dry_run: false,
      status: "completed",
      messages_sent: 2,
      historico_mensagens: 12,
      knowledge_source_ids: ["fonte-1"],
      ferramentas_truncadas: false,
    });
  });

  it("truncates turn error at the cap; entire stacks do not help readers", () => {
    const rowLocal = montarTracoDoTurno({ ...base, errorMessage: "e".repeat(LIMITE_DO_ERRO + 50) });

    expect(rowLocal.error_message).toHaveLength(LIMITE_DO_ERRO);
  });

  it("never records negative messages_sent or duration", () => {
    const rowLocal2 = montarTracoDoTurno({
      ...base,
      messagesSent: -3,
      ferramentas: [{ nome: "x", estado: "ok", erro: null, duracao_ms: -8 }],
    });

    expect(rowLocal2.messages_sent).toBe(0);
    expect(rowLocal2.ferramentas[0]?.duracao_ms).toBe(0);
  });

  it("caps the tool list and raises the truncation flag", () => {
    const toolsLocal = Array.from({ length: LIMITE_DE_FERRAMENTAS + 3 }, (_, i) => ({
      nome: `t${i}`,
      estado: "ok" as const,
      erro: null,
      duracao_ms: 1,
    }));

    const rowLocal3 = montarTracoDoTurno({ ...base, ferramentas: toolsLocal });

    expect(rowLocal3.ferramentas).toHaveLength(LIMITE_DE_FERRAMENTAS);
    expect(rowLocal3.ferramentas_truncadas).toBe(true);
  });

  it("COLLECTOR truncation reaches the row: list is already cut, flag is not", () => {
    const rowLocal4 = montarTracoDoTurno({
      ...base,
      ferramentas: [{ nome: "x", estado: "ok", erro: null, duracao_ms: 1 }],
      ferramentasTruncadas: true,
    });

    expect(rowLocal4.ferramentas_truncadas).toBe(true);
  });

  it("preview has its own key: without a job, run id identifies the row", () => {
    const rowLocal5 = montarTracoDoTurno({
      ...base,
      jobId: null,
      previewRunId: "run-9",
      isDryRun: true,
    });

    expect(rowLocal5.job_id).toBeNull();
    expect(rowLocal5.preview_run_id).toBe("run-9");
    expect(rowLocal5.is_dry_run).toBe(true);
  });

  it("empty id becomes NULL; scenario preview has no UUID", () => {
    const rowLocal6 = montarTracoDoTurno({ ...base, conversationId: "", contactId: "", agentId: "" });

    expect(rowLocal6.conversation_id).toBeNull();
    expect(rowLocal6.contact_id).toBeNull();
    expect(rowLocal6.agent_id).toBeNull();
  });
});

describe("records encerra_turno in the trace", () => {
  type Executavel = { execute: (input: unknown, options: unknown) => unknown };

  it("marked sends record `encerra_turno: true`", async () => {
    const tools = {
      send_message: tool(() => ({ ok: true, status: "enviada" })),
    } as unknown as ToolSet;
    const collectorLocal10 = criarColetorDeFerramentas();
    const involvedLocal6 = envolverFerramentasComTraco(tools, collectorLocal10, clockOfFake());

    await (involvedLocal6.send_message as Executavel).execute({ body: "oi", encerra_turno: true }, {});

    expect(collectorLocal10.listar()).toEqual([
      { nome: "send_message", estado: "ok", erro: null, duracao_ms: 5, encerra_turno: true },
    ]);
  });

  it("absent or false marker adds no key to the entry", async () => {
    const tools = {
      send_message: tool(() => ({ ok: true, status: "enviada" })),
    } as unknown as ToolSet;
    const collectorLocal11 = criarColetorDeFerramentas();
    const involvedLocal7 = envolverFerramentasComTraco(tools, collectorLocal11, clockOfFake());

    await (involvedLocal7.send_message as Executavel).execute({ body: "oi" }, {});
    await (involvedLocal7.send_message as Executavel).execute({ body: "oi", encerra_turno: false }, {});

    for (const inputLocal of collectorLocal11.listar()) expect(inputLocal).not.toHaveProperty("encerra_turno");
  });

  it("marked-send exceptions also retain the marker", async () => {
    const tools = {
      send_message: tool(() => {
        throw new Error("canal caiu");
      }),
    } as unknown as ToolSet;
    const collectorLocal12 = criarColetorDeFerramentas();
    const involvedLocal8 = envolverFerramentasComTraco(tools, collectorLocal12, clockOfFake());

    await expect(
      (involvedLocal8.send_message as Executavel).execute({ body: "oi", encerra_turno: true }, {}),
    ).rejects.toThrow("canal caiu");
    expect(collectorLocal12.listar()[0]).toMatchObject({ estado: "falhou", encerra_turno: true });
  });

  it("montarTracoDoTurno preserves the key without inventing it", () => {
    const rowLocal7 = montarTracoDoTurno({
      organizationId: "org-1",
      jobId: "job-1",
      previewRunId: null,
      conversationId: "conv-1",
      contactId: "lead-1",
      agentId: null,
      agentVersionId: null,
      isDryRun: false,
      status: "completed",
      abortReason: null,
      errorCode: null,
      errorMessage: null,
      provider: null,
      model: null,
      messagesSent: 1,
      historicoMensagens: null,
      knowledgeSourceIds: [],
      ferramentas: [
        { nome: "send_message", estado: "ok", erro: null, duracao_ms: 3, encerra_turno: true },
        { nome: "update_lead_state", estado: "ok", erro: null, duracao_ms: 4 },
      ],
    });

    expect(rowLocal7.ferramentas).toEqual([
      { nome: "send_message", estado: "ok", erro: null, duracao_ms: 3, encerra_turno: true },
      { nome: "update_lead_state", estado: "ok", erro: null, duracao_ms: 4 },
    ]);
  });
});
