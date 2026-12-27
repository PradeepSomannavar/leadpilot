import { describe, expect, it } from "vitest";

import {
  determineOutcomeWithResult,
  determinePromiseOwner,
  calledToolNames,
} from "@/lib/agent-engine/agent/operator-turn";


const RAN_WITH_HAND = {
  ferramentasChamadas: [] as readonly string[],
  temRetornoVivo: false,
  operadorRodou: true,
  operadorTemFerramentas: true,
};

describe("determinePromiseOwner — who was responsible", () => {
  it("tool called this turn takes the promise", () => {
    expect(
      determinePromiseOwner({ ...RAN_WITH_HAND, ferramentasChamadas: ["crm_schedule_followup"] }),
    ).toEqual({ assumida: true, por: "ferramenta_do_operador" });
  });

  it("If waiting, a person makes the promise — the question is already with the team", () => {
    expect(determinePromiseOwner({ ...RAN_WITH_HAND, temCasoAberto: true })).toEqual({
      assumida: true,
      por: "caso_aberto",
    });
  });

  it("return already scheduled assumes the promise, even without the shift taking action", () => {
    expect(determinePromiseOwner({ ...RAN_WITH_HAND, temRetornoVivo: true })).toEqual({
      assumida: true,
      por: "retorno_agendado",
    });
  });

  it("ORDER: tool AND return together — this turn's tool wins", () => {
    expect(
      determinePromiseOwner({
        ...RAN_WITH_HAND,
        ferramentasChamadas: ["crm_move_lead_stage"],
        temRetornoVivo: true,
      }),
    ).toEqual({ assumida: true, por: "ferramenta_do_operador" });
  });

  it("live feedback takes over even with the SKIP Operator — the disconnected role does not undo what exists", () => {
    expect(
      determinePromiseOwner({ ...RAN_WITH_HAND, temRetornoVivo: true, operadorRodou: false }),
    ).toEqual({ assumida: true, por: "retorno_agendado" });
  });

  it("spun, had a hand, and didn't act - no one assumed", () => {
    expect(determinePromiseOwner(RAN_WITH_HAND)).toEqual({
      assumida: false,
      porque: "operador_nao_agiu",
    });
  });

  it("ORDER: ran WITHOUT marked capacity — expires `operador_sem_ferramentas`", () => {
    expect(determinePromiseOwner({ ...RAN_WITH_HAND, operadorTemFerramentas: false })).toEqual({
      assumida: false,
      porque: "operador_sem_ferramentas",
    });
  });

  it("it didn’t work and there is no return — no one assumed it, and the reason is something else", () => {
    expect(
      determinePromiseOwner({ ...RAN_WITH_HAND, operadorRodou: false, operadorTemFerramentas: false }),
    ).toEqual({ assumida: false, porque: "operador_nao_rodou" });
  });
});

describe("namesOfCallTools — where the action is read from", () => {
  it("account called from the FIRST step — the case that `result.toolCalls` would lose", () => {
    const output = {
      result: {
        steps: [
          { toolCalls: [{ toolName: "crm_schedule_followup" }] },
          { toolCalls: [] },
        ],
      },
    };
    expect(calledToolNames(output)).toEqual(["crm_schedule_followup"]);
  });

  it("join the steps in order", () => {
    const output = {
      result: {
        steps: [
          { toolCalls: [{ toolName: "crm_update_lead" }] },
          { toolCalls: [{ toolName: "crm_move_lead_stage" }] },
        ],
      },
    };
    expect(calledToolNames(output)).toEqual(["crm_update_lead", "crm_move_lead_stage"]);
  });

  it("no template call (null output) returns empty list, does not overflow", () => {


    expect(calledToolNames(null)).toEqual([]);
  });

  it("step without toolCalls does not count as action", () => {
    expect(calledToolNames({ result: { steps: [{}, {}] } })).toEqual([]);
  });
});

describe("determineOutcomeWithResult — the thread between the search and the rule", () => {
  const entry = {
    ferramentasChamadas: [] as readonly string[],
    operadorRodou: true,
    operadorTemFerramentas: true,
    conversationId: "conv",
  };
  const withoutCase = async () => false;

  it("LIVE return on the bank becomes `retorno_agendado` — the wire charges", async () => {
    const owner = await determineOutcomeWithResult({} as never, "org", "lead", 1, entry, async () => ({
      id: "r-1",
    }), withoutCase);
    expect(owner, "sem o fio, a Central volta a acusar quem acabou de agendar").toEqual({
      assumida: true,
      por: "retorno_agendado",
    });
  });

  it("WITHOUT a return in the bank, the outcome is different — the probe distinguishes", async () => {
    const owner = await determineOutcomeWithResult({} as never, "org", "lead", 1, entry, async () => null, withoutCase);
    expect(owner).not.toEqual({ assumida: true, por: "retorno_agendado" });
  });

  it("open case IN CONVERSATION of the turn becomes `caso_aberto` — the thread carries the conversation", async () => {
    const questions: string[] = [];
    const owner = await determineOutcomeWithResult({} as never, "org", "lead", 1, entry, async () => null, async (t, c) => {
      questions.push(`${t}/${c}`);
      return true;
    });
    expect(owner).toEqual({ assumida: true, por: "caso_aberto" });
    expect(questions).toEqual(["org/conv"]);
  });
});
