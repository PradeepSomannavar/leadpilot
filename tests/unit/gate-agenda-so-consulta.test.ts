import { describe, expect, it } from "vitest";

import { agendaStallGate, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import { temFerramentaDeAgenda } from "@/lib/agent-engine/agent/inbound-turn";


const PROMISE = "Vou verificar o horário e já te aviso!";
const CONFIRMED = "Prontinho, seu horário está confirmado para quinta!";

const ONLY_QUERY = ["crm_find_free_slots"] as const;

function ctx(over: {
  active: boolean;
  ferramentas: readonly string[];
  toolCalledThisTurn: boolean;
  body: string;
}): GateContext {
  const { body, ...calendar } = over;
  return {
    now: new Date("2026-09-14T12:00:00Z"),
    body,
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    agenda: calendar,
  };
}

describe("temFerramentaDeAgenda", () => {
  it("account of consulting, and not just of marking", () => {
    expect(temFerramentaDeAgenda(["crm_find_free_slots"])).toBe(true);
    expect(temFerramentaDeAgenda(["crm_book_appointment"])).toBe(true);
    expect(temFerramentaDeAgenda(["crm_reschedule_appointment"])).toBe(true);
  });

  it("those who do not have any agenda tool remain unarmed", () => {

    expect(temFerramentaDeAgenda(["crm_get_contact", "crm_list_pipelines"])).toBe(false);
    expect(temFerramentaDeAgenda([])).toBe(false);
  });
});

describe("agendaStallGate on query-only agent", () => {
  it("vetoes the promise to check without having consulted", () => {
    const v = agendaStallGate.evaluate(
      ctx({ active: true, ferramentas: ONLY_QUERY, toolCalledThisTurn: false, body: PROMISE }),
    );
    expect(v.pass).toBe(false);
  });

  it("vetoes stating that it is confirmed — he cannot even confirm", () => {
    const v = agendaStallGate.evaluate(
      ctx({ active: true, ferramentas: ONLY_QUERY, toolCalledThisTurn: false, body: CONFIRMED }),
    );
    expect(v.pass).toBe(false);
  });

  it("passes after the query has run in the shift", () => {
    const v = agendaStallGate.evaluate(
      ctx({ active: true, ferramentas: ONLY_QUERY, toolCalledThisTurn: true, body: PROMISE }),
    );
    expect(v.pass).toBe(true);
  });

  it("the veto does NOT call for a tool that it does not have", () => {


    const v = agendaStallGate.evaluate(
      ctx({ active: true, ferramentas: ONLY_QUERY, toolCalledThisTurn: false, body: PROMISE }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) return;
    expect(v.reason).toContain("crm_find_free_slots");
    expect(v.reason).not.toContain("crm_book_appointment");
    expect(v.reason).not.toContain("crm_reschedule_appointment");
  });

  it("those who CAN mark see the veto as the marking tool they have", () => {
    const v = agendaStallGate.evaluate(
      ctx({
        active: true,
        ferramentas: ["crm_find_free_slots", "crm_book_appointment"],
        toolCalledThisTurn: false,
        body: PROMISE,
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) return;
    expect(v.reason).toContain("crm_book_appointment");
  });
});
