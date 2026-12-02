import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  CHECKPOINT_INSTRUCTION,
  checkpointContentSchema,
  correcaoDoFechamento,
  fecharOTurno,
  FechamentoRecusado,
  parseCheckpointText,
  tirarLinkDaReuniao,
} from "@/lib/agent-engine/agent/abertura/checkpoint";
import { declaracaoDoTurnoSchema } from "@/lib/agent-engine/agent/declaracao";

const VALIDO = JSON.stringify({
  commitments: [],
  objections: [],
  next_action: "confirmar a entrega",
  rolling_summary: "Cliente pediu o producto y pasó la ubicación.",
  declaracao: { intencoes: [], promessas: [], nada_a_declarar: true },
});


const WITH_KEY_MORE = JSON.stringify({
  commitments: [],
  objections: [],
  next_action: null,
  rolling_summary: "resumo",
  declaracao: { intencoes: [], promessas: [], nada_a_declarar: true, observacoes: "x" },
});

type Extra = Array<{ role: "assistant" | "user"; content: string }>;

function template(...responses: string[]) {
  const calls: Extra[] = [];
  const ask = vi.fn(async (extra: Extra) => {
    calls.push(extra);
    const text = responses[calls.length - 1];
    if (text === undefined) throw new Error("chamada a mais do que o esperado");
    return { text, callId: `call-${calls.length}` };
  });
  return { pedir: ask, chamadas: calls };
}

describe("turn closing fixes before repeating the turn", () => {
  it("valid the first time: just one call, without correction", async () => {
    const m = template(VALIDO);
    const r = await fecharOTurno({ pedir: m.pedir });
    expect(m.pedir).toHaveBeenCalledTimes(1);
    expect(m.chamadas[0]).toEqual([]);
    expect(r.corrigido).toBe(false);
    expect(r.resposta.callId).toBe("call-1");
    expect(r.content.next_action).toBe("confirmar a entrega");
  });

  it("⭐ extra key in the declaration: the 2nd call leads to the rejected response and the problem — and the corrected content is valid", async () => {
    const m = template(WITH_KEY_MORE, VALIDO);
    const log = { warn: vi.fn() };
    const r = await fecharOTurno({ pedir: m.pedir, log });

    expect(m.pedir).toHaveBeenCalledTimes(2);
    const [assistant, correction] = m.chamadas[1]!;
    expect(assistant).toEqual({ role: "assistant", content: WITH_KEY_MORE });
    expect(correction!.role).toBe("user");
    expect(correction!.content).toContain("declaracao: unrecognized_keys (fields that don't exist: observacoes)");


    expect(correction!.content).toContain(
      "inside declaracao: intencoes (each item with o_que e evidencia), promessas (each item with o_que e prazo) e nada_a_declarar",
    );
    expect(r.corrigido).toBe(true);
    expect(r.resposta.callId).toBe("call-2");
    expect(r.content.declaracao).toEqual({ intencoes: [], promessas: [], nada_a_declarar: true });


    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls[0])).not.toContain("resumo");
    expect(JSON.stringify(log.warn.mock.calls[0])).not.toContain("observacoes");
  });

  it("refused twice: the same error appears as before, and the queue re-attempts the turn as always", async () => {
    const m = template(WITH_KEY_MORE, "sem json nenhum");
    await expect(fecharOTurno({ pedir: m.pedir })).rejects.toThrow(
      "turn closing without checkpoint JSON — run retried by the queue",
    );
    expect(m.pedir).toHaveBeenCalledTimes(2);
  });

  it("Supplier failure is not a refusal: goes up immediately, without a second call", async () => {
    const ask = vi.fn(async () => {
      throw new Error("provider 503");
    });
    await expect(fecharOTurno({ pedir: ask })).rejects.toThrow("provider 503");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("the adjustment (meeting link) is valid in both attempts", async () => {
    const withLink = VALIDO.replace("confirmar a entrega", "entrar em https://meet.google.com/abc-defg-hij");
    const m = template(WITH_KEY_MORE, withLink);
    const r = await fecharOTurno({ pedir: m.pedir, ajustar: (t) => t.replace(/https:\/\/meet\.google\.com\/[a-z-]+/g, "[link]") });
    expect(r.content.next_action).toBe("entrar em [link]");
  });

  it("correction names leave the schema: new field in the contract appears in the correction without editing the text", () => {
    const textLocal = correcaoDoFechamento("x");
    for (const field of Object.keys(checkpointContentSchema.shape)) expect(textLocal).toContain(field);
    for (const field of Object.keys(declaracaoDoTurnoSchema.shape)) expect(textLocal).toContain(field);
  });

  it(".strict() is still valid: parse continues to refuse additional fields (the correction teaches, does not delete)", () => {
    expect(() => parseCheckpointText(WITH_KEY_MORE)).toThrow(FechamentoRecusado);
    expect(correcaoDoFechamento("declaracao: unrecognized_keys")).toMatch(/Reply again with ONLY the JSON, with these names and no others\./);
  });

  it("the shift ends here — and with the usual instructions as the first question", () => {
    const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    expect(source).toContain("await fecharOTurno({");
    expect(source).toMatch(/\{ role: 'user', content: CHECKPOINT_INSTRUCTION \},\s*\.\.\.correcao,/);
    expect(CHECKPOINT_INSTRUCTION).toContain("No text outside the JSON.");
  });
  it("corrects o_what in the second commitment without deleting the promise", async () => {
    const promise = { o_que: "retornar a resposta da equipe", prazo: null };
    const corrected = { ...JSON.parse(VALIDO), declaracao: { intencoes: [], promessas: [{ o_que: "confirmar o pedido", prazo: null }, promise], nada_a_declarar: false } };
    const invalido = JSON.parse(JSON.stringify(corrected));
    invalido.declaracao.promessas[1] = { o_what: promise.o_que, prazo: null };
    const m = template(JSON.stringify(invalido), JSON.stringify(corrected));
    const r = await fecharOTurno({ pedir: m.pedir });
    expect(m.pedir).toHaveBeenCalledTimes(2);
    expect(m.chamadas[1]![1]!.content).toContain("declaracao.promessas.1.o_que: invalid_type");
    expect(r.corrigido).toBe(true);
    expect(r.content.declaracao?.promessas).toEqual(corrected.declaracao.promessas);
  });

});

describe("the closure format reservation", () => {
  function inTemplate(model: string | undefined, ...responses: string[]) {
    const m = template(...responses);
    const ask = vi.fn(async (extra: Extra) => ({ ...(await m.pedir(extra)), ...(model ? { model } : {}) }));
    return { pedir: ask, chamadas: m.chamadas };
  }

  it("⭐ two refusals in the point model: the 3rd call goes to the agent model, without the rejected responses, and its content is valid", async () => {
    const point = inTemplate("barato", WITH_KEY_MORE, WITH_KEY_MORE);
    const reserveAsk = vi.fn(async () => ({ text: VALIDO, callId: "call-3", model: "agente" }));
    const log = { warn: vi.fn() };
    const r = await fecharOTurno({ pedir: point.pedir, reserva: { modelo: "agente", pedir: reserveAsk }, log });

    expect(point.pedir).toHaveBeenCalledTimes(2);
    expect(reserveAsk).toHaveBeenCalledTimes(1);
    expect(reserveAsk).toHaveBeenCalledWith();
    expect(r.corrigido).toBe(true);
    expect(r.resposta.callId).toBe("call-3");
    expect(r.content.next_action).toBe("confirmar a entrega");

    expect(log.warn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.warn.mock.calls[1])).toContain("barato");
    expect(JSON.stringify(log.warn.mock.calls[1])).not.toContain("resumo");
  });

  it("the adjustment (meeting link) is also valid when booking", async () => {
    const withLink = JSON.stringify({ ...JSON.parse(VALIDO), rolling_summary: "Reunião em https://meet.google.com/abc-defg-hij" });
    const point = inTemplate("barato", WITH_KEY_MORE, WITH_KEY_MORE);
    const r = await fecharOTurno({
      pedir: point.pedir,
      reserva: { modelo: "agente", pedir: async () => ({ text: withLink, callId: "call-3", model: "agente" }) },
      ajustar: tirarLinkDaReuniao,
    });
    expect(r.content.rolling_summary).not.toContain("meet.google.com");
    expect(r.content.rolling_summary).toContain("[link da reunião disponível na Agenda]");
  });

  it("fence: whoever refused is ALREADY the agent model — no 3rd call, the error goes up as before", async () => {
    const point = inTemplate("agente", WITH_KEY_MORE, WITH_KEY_MORE);
    const reserveAsk = vi.fn(async () => ({ text: VALIDO, callId: "call-3", model: "agente" }));
    await expect(fecharOTurno({ pedir: point.pedir, reserva: { modelo: "agente", pedir: reserveAsk } })).rejects.toThrow(
      FechamentoRecusado,
    );
    expect(reserveAsk).not.toHaveBeenCalled();
  });

  it("fence: the reservation also refused goes up to its ClosingRefused", async () => {
    const point = inTemplate("barato", WITH_KEY_MORE, WITH_KEY_MORE);
    await expect(
      fecharOTurno({ pedir: point.pedir, reserva: { modelo: "agente", pedir: async () => ({ text: "sem json nenhum", callId: "call-3", model: "agente" }) } }),
    ).rejects.toThrow("turn closing without checkpoint JSON — run retried by the queue");
  });

  it("fence: supplier failure on the first call goes up immediately, without correction or reservation", async () => {
    const ask = vi.fn(async (): Promise<{ text: string; callId: string; model: string }> => {
      throw new Error("provider 503");
    });
    const reserveAsk = vi.fn(async () => ({ text: VALIDO, callId: "call-3", model: "agente" }));
    await expect(fecharOTurno({ pedir: ask, reserva: { modelo: "agente", pedir: reserveAsk } })).rejects.toThrow("provider 503");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(reserveAsk).not.toHaveBeenCalled();
  });

  it("fence: response without `model` — today's behavior, error goes up", async () => {
    const point = inTemplate(undefined, WITH_KEY_MORE, WITH_KEY_MORE);
    const reserveAsk = vi.fn(async () => ({ text: VALIDO, callId: "call-3", model: "agente" }));
    await expect(fecharOTurno({ pedir: point.pedir, reserva: { modelo: "agente", pedir: reserveAsk } })).rejects.toThrow(
      FechamentoRecusado,
    );
    expect(reserveAsk).not.toHaveBeenCalled();
  });

  it("shift passes booking with agent template and call marked as format booking", () => {
    const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    expect(source).toMatch(/reserva:\s*agentConfig !== null\s*\?\s*\{ modelo: agentConfig\.model, pedir: \(\) => pedirOFechamento\(\[\], true\) \}/);
    expect(source).toContain("...(reservaDeFormato ? { reservaDeFormato } : {}),");
    expect(source).toContain("ajustar: tirarLinkDaReuniao,");
  });
});
