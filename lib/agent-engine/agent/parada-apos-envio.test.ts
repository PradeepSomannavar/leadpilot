import { generateText, stepCountIs, tool, type StopCondition, type ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createFakeRegistry } from "../edge/llm/providers";
import {
  CAMPO_ENCERRA_TURNO,
  criarParadaAposEnvioFinal,
  envioAnunciaAcaoSeguinte,
} from "./parada-apos-envio";

interface Chamada {
  toolName: string;
  input: Record<string, unknown>;

  output?: unknown;
}

function step(calls: Chamada[]) {
  return {
    toolCalls: calls.map((c, i) => ({ toolCallId: `c${i}`, toolName: c.toolName, input: c.input })),
    toolResults: calls
      .filter((c) => "output" in c)
      .map((c, i) => ({ toolCallId: `c${i}`, toolName: c.toolName, input: c.input, output: c.output })),
  };
}

const SENT = { ok: true, status: "enviada", message_id: "m1" };
const NEUTRAL = "Funcionamos de segunda a sexta, das 9h às 18h.";
const PROMISE_OF_HUMAN = "Vou chamar alguém da equipe para te atender.";
const PROMISE_OF_RETURN = "Combinado, retomamos amanhã às 9h.";

const send = (body: string, extra: Record<string, unknown> = {}, output: unknown = SENT): Chamada => ({
  toolName: "send_message",
  input: { body, ...extra },
  output,
});
const final = (body: string, output: unknown = SENT) => send(body, { encerra_turno: true }, output);

function forValue(
  stepsLocal: ReturnType<typeof step>[],
  options: { casoAberto?: boolean; retornoAgendado?: boolean; keywords?: string[] } = {},
): boolean {
  const stop = criarParadaAposEnvioFinal({
    handoffKeywords: options.keywords ?? [],
    casoAbertoNesteTurno: () => options.casoAberto ?? false,
    retornoAgendadoNesteTurno: () => options.retornoAgendado ?? false,
  });
  return stop({ steps: stepsLocal as never }) as boolean;
}

describe("STOPS — accepted send marked final without an announced action", () => {
  it("single 'enviada' send with encerra_turno and a neutral body", () => {
    expect(forValue([step([final(NEUTRAL)])])).toBe(true);
  });

  it("'aceita_aguardando_canal' is also an accepted send", () => {
    expect(forValue([step([final(NEUTRAL, { ok: true, status: "aceita_aguardando_canal" })])])).toBe(true);
  });

  it("two accepted sends in a step, one marked final", () => {
    expect(forValue([step([send("Oi, tudo bem?"), final(NEUTRAL)])])).toBe(true);
  });

  it("human promise with successful request_human_handoff in a previous step", () => {
    const handoff: Chamada = { toolName: "request_human_handoff", input: {}, output: { ok: true, status: "handed_off" } };
    expect(forValue([step([handoff]), step([final(PROMISE_OF_HUMAN)])])).toBe(true);
  });

  it("human promise with a case opened this turn", () => {
    expect(forValue([step([final(PROMISE_OF_HUMAN)])], { casoAberto: true })).toBe(true);
  });

  it("return promise with follow-up scheduled this turn", () => {
    expect(forValue([step([final(PROMISE_OF_RETURN)])], { retornoAgendado: true })).toBe(true);
  });
});

describe("DOES NOT STOP — no marker, no accepted send, or mixed step", () => {
  it("without the marker", () => {
    expect(forValue([step([send(NEUTRAL)])])).toBe(false);
  });

  it("encerra_turno: false", () => {
    expect(forValue([step([send(NEUTRAL, { encerra_turno: false })])])).toBe(false);
  });

  it.each([
    ["corpo_vazio"],
    ["duplicate_suppressed"],
    ["case_promise_without_case"],
    ["circuit_breaker_blocked"],
  ])("rejected send (%s) returns to the model", (code) => {
    expect(forValue([step([final(NEUTRAL, { ok: false, error: { code, message: "x" } })])])).toBe(false);
  });

  it("'enviada' with `aviso` for a missing photo returns to the model", () => {
    expect(forValue([step([final(NEUTRAL, { ...SENT, aviso: "1 foto(s) não puderam ser enviadas" })])])).toBe(false);
  });

  it("'simulated' status in preview is not an accepted send", () => {
    expect(forValue([step([final(NEUTRAL, { ok: true, status: "simulated" })])])).toBe(false);
  });

  it("step with send_message + update_lead_state", () => {
    const state: Chamada = { toolName: "update_lead_state", input: { stage: "contacted" }, output: { ok: true } };
    expect(forValue([step([final(NEUTRAL), state])])).toBe(false);
  });

  it("call without a result (toolResults < toolCalls)", () => {
    expect(forValue([step([final(NEUTRAL), { toolName: "send_message", input: { body: "x" } }])])).toBe(false);
  });

  it("two marked sends, one rejected", () => {
    const rejected = final("Outra coisa", { ok: false, error: { code: "spinning", message: "x" } });
    expect(forValue([step([final(NEUTRAL), rejected])])).toBe(false);
  });

  it("step without calls", () => {
    expect(forValue([step([])])).toBe(false);
  });

  it("no steps", () => {
    expect(forValue([])).toBe(false);
  });
});

describe("DOES NOT STOP — the LOCK: body announces an unfinished action", () => {
  it("'Vou chamar alguém da equipe…' without handoff or case", () => {
    expect(forValue([step([final(PROMISE_OF_HUMAN)])])).toBe(false);
  });

  it("same body with an earlier REJECTED request_human_handoff due to invalid payload", () => {
    const rejectedLocal: Chamada = {
      toolName: "request_human_handoff",
      input: {},
      output: { ok: false, error: { code: "invalid_payload", message: "x" } },
    };
    expect(forValue([step([rejectedLocal]), step([final(PROMISE_OF_HUMAN)])])).toBe(false);
  });

  it("'retomamos amanhã às 9h' without follow-up", () => {
    expect(forValue([step([final(PROMISE_OF_RETURN)])])).toBe(false);
  });

  it("HUMAN promise with only a scheduled follow-up: follow-up does not authorize human promises", () => {
    expect(forValue([step([final(PROMISE_OF_HUMAN)])], { retornoAgendado: true })).toBe(false);
  });

  it("'vou confirmar com o Fulano' with handoff_keywords ['Fulano']", () => {
    const bodyLocal = "Vou confirmar com o Fulano e te falo.";
    expect(forValue([step([final(bodyLocal)])], { keywords: ["Fulano"] })).toBe(false);

    expect(forValue([step([final(bodyLocal)])])).toBe(true);
  });

  it("'Vou verificar os horários de quinta e já te aviso' (calendar stalling)", () => {
    expect(forValue([step([final("Vou verificar os horários de quinta e já te aviso.")])])).toBe(false);
  });

  it("lock examines ALL step sends, not only the marked one", () => {
    expect(forValue([step([send(PROMISE_OF_HUMAN), final(NEUTRAL)])])).toBe(false);
  });

  it("unmarked human promise in step 1, marked neutral body in step 2", () => {
    expect(forValue([step([send(PROMISE_OF_HUMAN)]), step([final(NEUTRAL)])])).toBe(false);

    const handoff: Chamada = { toolName: "request_human_handoff", input: {}, output: { ok: true } };
    expect(
      forValue([step([send(PROMISE_OF_HUMAN)]), step([handoff]), step([final(NEUTRAL)])]),
    ).toBe(true);
  });

  it("a return promise in a previous step also prevents stopping", () => {
    expect(forValue([step([send(PROMISE_OF_RETURN)]), step([final(NEUTRAL)])])).toBe(false);
  });

  it("a REJECTED send in a previous step does not count; its body was not sent", () => {
    const rejectedLocal2 = send(PROMISE_OF_HUMAN, {}, { ok: false, error: { code: "spinning", message: "x" } });
    expect(forValue([step([rejectedLocal2]), step([final(NEUTRAL)])])).toBe(true);
  });
});

describe("envioAnunciaAcaoSeguinte — casePromiseGate release rule", () => {
  const nothing = { humanoAcionado: false, retornoGarantido: false };

  it("neutral bodies announce nothing", () => {
    expect(envioAnunciaAcaoSeguinte(NEUTRAL, [], nothing)).toBe(false);
  });

  it("triggering a human releases the human promise", () => {
    expect(envioAnunciaAcaoSeguinte(PROMISE_OF_HUMAN, [], nothing)).toBe(true);
    expect(envioAnunciaAcaoSeguinte(PROMISE_OF_HUMAN, [], { humanoAcionado: true, retornoGarantido: true })).toBe(false);
  });

  it("guaranteed return releases only the return promise", () => {
    expect(envioAnunciaAcaoSeguinte(PROMISE_OF_RETURN, [], { humanoAcionado: false, retornoGarantido: true })).toBe(false);
    expect(envioAnunciaAcaoSeguinte(PROMISE_OF_HUMAN, [], { humanoAcionado: false, retornoGarantido: true })).toBe(true);
  });

  it("calendar promises are never released; the announced action belongs to the loop", () => {
    const calendar = "Vou verificar os horários de quinta e já te aviso.";
    expect(envioAnunciaAcaoSeguinte(calendar, [], { humanoAcionado: true, retornoGarantido: true })).toBe(true);
  });
});

describe("AI SDK contract — stopWhen receives steps with input and output", () => {
  const USAGE = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };

  async function run(stopWhenLocal: StopCondition<ToolSet> | undefined): Promise<number> {
    let callsLocal = 0;
    const factory = createFakeRegistry(async () => {
      callsLocal += 1;
      if (callsLocal === 1) {
        return {
          content: [
            {
              type: "tool-call" as const,
              toolCallId: "c1",
              toolName: "send_message",
              input: JSON.stringify({ body: NEUTRAL, encerra_turno: true }),
            },
          ],
          finishReason: { unified: "tool-calls" as const, raw: undefined },
          usage: USAGE,
          warnings: [],
        };
      }
      return {
        content: [{ type: "text" as const, text: "terminei" }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: USAGE,
        warnings: [],
      };
    }).anthropic;
    if (!factory) throw new Error("o provedor fake não existe");

    const tools: ToolSet = {
      send_message: tool({
        inputSchema: z.object({ body: z.string() }).extend(CAMPO_ENCERRA_TURNO),
        execute: async () => SENT,
      }),
    };
    await generateText({
      model: factory("k", "m"),
      prompt: "oi",
      tools,
      stopWhen: stopWhenLocal === undefined ? stepCountIs(5) : [stepCountIs(5), stopWhenLocal],
    });
    return callsLocal;
  }

  it("with predicate, the loop stops after the final send: 1 model call", async () => {
    const stopLocal = criarParadaAposEnvioFinal({
      handoffKeywords: [],
      casoAbertoNesteTurno: () => false,
      retornoAgendadoNesteTurno: () => false,
    });
    expect(await run(stopLocal)).toBe(1);
  });

  it("without predicate, the model is called again just to finish: 2 calls", async () => {
    expect(await run(undefined)).toBe(2);
  });
});
