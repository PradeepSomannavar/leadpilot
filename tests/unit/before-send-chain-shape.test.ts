import { describe, expect, it } from "vitest";

import {
  BEFORE_SEND_CHAIN_VERSION,
  BEFORE_SEND_GATES,
} from "@/lib/agent-engine/guardrails/before-send";

const ORDER_EXPECTED = [
  "stop",
  "lgpd",
  "pacing",
  "messaging_window",
  "teto_de_respostas",
  "spinning",
  "promise",
  "concessao_sem_lastro",
  "semantic_promise",
  "factual_claim",
  "case_promise",
  "internal_vocabulary",
  "clinical_claim",
  "commercial_restriction",
  "agenda_stall",
  "horario_da_agenda",
  "registro_sem_efeito",
  "disclosure",
] as const;

describe("shape of the before_send chain", () => {
  it("the order is exactly this — changing it is changing security behavior", () => {
    expect(BEFORE_SEND_GATES.map((g) => g.name)).toEqual([...ORDER_EXPECTED]);
  });

  it("stop is ALWAYS the first — opt-out is not evaluated after spending window", () => {


    expect(BEFORE_SEND_GATES[0]!.name).toBe("stop");
  });

  it("the two gates of 'can I talk now?' stand side by side", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("messaging_window")).toBe(names.indexOf("pacing") + 1);
  });

  it("the ceiling of responses per conversation runs after the window and before spinning (#4590)", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("teto_de_respostas")).toBe(names.indexOf("messaging_window") + 1);
    expect(names.indexOf("teto_de_respostas")).toBeLessThan(names.indexOf("spinning"));
  });

  it("lgpd comes before any gate that uses resources", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("lgpd")).toBeLessThan(names.indexOf("pacing"));
  });

  it("the version follows the list: changed the chain, bump the version", () => {
    expect(BEFORE_SEND_GATES).toHaveLength(18);
    expect(BEFORE_SEND_CHAIN_VERSION).toBe(14);
  });

  it("internal_vocabulary runs BEFORE disclosure — inspects the model text, not the spliced one", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("internal_vocabulary")).toBeLessThan(names.indexOf("disclosure"));
    expect(names.indexOf("internal_vocabulary")).toBe(names.indexOf("case_promise") + 1);
  });

  it("agenda_stall runs BEFORE the disclosure and AFTER the internal_vocabulary — same reason: model text, not the amended one", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("agenda_stall")).toBeLessThan(names.indexOf("disclosure"));
    expect(names.indexOf("agenda_stall")).toBeGreaterThan(names.indexOf("internal_vocabulary"));
  });

  it("clinical_claim is between internal_vocabulary and agenda_stall — template text, before any amendments", () => {


    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("clinical_claim")).toBe(names.indexOf("internal_vocabulary") + 1);
    expect(names.indexOf("commercial_restriction")).toBe(names.indexOf("clinical_claim") + 1);
    expect(names.indexOf("agenda_stall")).toBe(names.indexOf("commercial_restriction") + 1);
  });

  it("no repeated gate — duplicate name would break trace reading", () => {
    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("registration_without_effect is between agenda_stall and disclosure — model text, never amended", () => {


    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("registro_sem_efeito")).toBeGreaterThan(names.indexOf("agenda_stall"));
    expect(names.indexOf("registro_sem_efeito")).toBeLessThan(names.indexOf("disclosure"));
  });

  it("concessao_sem_lastro is right after promise and before semantic_promise", () => {


    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("concessao_sem_lastro")).toBe(names.indexOf("promise") + 1);
    expect(names.indexOf("semantic_promise")).toBe(names.indexOf("concessao_sem_lastro") + 1);
  });

  it("horario_da_agenda is right after agenda_stall — the agenda family together, before disclosure", () => {


    const names = BEFORE_SEND_GATES.map((g) => g.name);
    expect(names.indexOf("horario_da_agenda")).toBe(names.indexOf("agenda_stall") + 1);
    expect(names.indexOf("horario_da_agenda")).toBeLessThan(names.indexOf("disclosure"));
  });
});
