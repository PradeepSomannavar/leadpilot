import { describe, it, expect } from "vitest";

import { boaNoticia, montaLacunas } from "@/components/ai/EvolutionGaps";
import { descricaoResultado, taxaDeAjuda } from "@/app/app/ai/evolution/_client";
import { aggregateEvolution, type EvolutionInput } from "@/lib/ai/evolution/aggregate";

describe("boaNoticia — each statement needs its own evidence", () => {
  it("no search in the base, does NOT claim that the questions were answered", () => {
    const t = boaNoticia(0, 12, 3);
    expect(t).not.toContain("every question found an answer in your materials");
    expect(t).toContain("every conversation found where to go");
    expect(t).toContain("every step of the conversation has a pipeline stage that receives it");
    expect(t).toContain("nobody looked up your knowledge base");
  });

  it("without forwarding, DOES NOT state that the conversations found their destination", () => {
    const t = boaNoticia(30, 0, 3);
    expect(t).toContain("every question found an answer in your materials");
    expect(t).not.toContain("every conversation found where to go");
    expect(t).toContain("no conversation was routed");
  });

  it("without a funnel fitted, DO NOT praise funnels that do not exist", () => {


    const t = boaNoticia(30, 12, 0);
    expect(t).not.toContain("every step of the conversation has a pipeline stage that receives it");
    expect(t).toContain("you don't have any pipeline set up yet");
  });

  it("without any evidence, open for the reason and not for the good news", () => {
    const t = boaNoticia(0, 0, 0);
    expect(t).toContain("It's not possible to say yet whether anything is stuck:");
    expect(t).not.toContain("Nothing stuck in this period:");
    expect(t).not.toContain("every question found an answer in your materials");
    expect(t).not.toContain("every conversation found where to go");
    expect(t).not.toContain("every step of the conversation has a pipeline stage that receives it");
  });

  it("with the three pieces of evidence, it affirms everything and without reservation", () => {
    const t = boaNoticia(30, 12, 3);
    expect(t).toContain("Nothing stuck in this period:");
    expect(t).toContain("every question found an answer in your materials");
    expect(t).toContain("every conversation found where to go");
    expect(t).toContain("every step of the conversation has a pipeline stage that receives it");
    expect(t).not.toContain("One caveat:");
  });
});

describe("funnel gap — the button closes the cycle, and the cycle has guard", () => {
  const withoutFuniz = {
    pipelines_evaluated: 1,
    knowledge_near_misses: 0,
    knowledge_empty: 0,
    router_no_match: 0,
    router_failed: 0,
  };
  const gapOf = (steps: string[]) =>
    montaLacunas({
      ...withoutFuniz,
      unmapped_agent_steps: [{ pipeline_name: "Orders", steps }],
    })[0]!;

  it("points to the screen that fixes it, not the board", () => {
    const l = gapOf(["new"]);
    expect(l.href).toBe("/app/settings/tenant/pipelines");
    expect(l.href).not.toBe("/app/kanban");
  });

  it("the button verb is of action, not observation", () => {
    const l = gapOf(["new"]);
    expect(l.cta).toBe("Choose the stage for each step");
    expect(l.cta).not.toMatch(/^View/);
  });

  it("names the steps with the SAME vocabulary as the target screen", () => {


    const l = gapOf(["new", "qualifying"]);
    expect(l.texto).toContain("New lead");
    expect(l.texto).toContain("Qualifying");
    expect(l.texto).not.toContain("contato novo");
    expect(l.texto).not.toContain("entendendo o que ele precisa");
  });

  it("promises “you choose yourself” without reservations when you can choose", () => {
    const l = gapOf(["new", "contacted"]);
    expect(l.texto).toContain("you choose, step by step");
    expect(l.texto).not.toContain("that's for whoever installed the system");
  });

  it("gain/loss caveat, because the screen may not have anything to offer", () => {
    const l = gapOf(["new", "won", "lost"]);
    expect(l.texto).toContain("«Won» and «Lost» are exceptions");
    expect(l.texto).toContain("that's for whoever installed the system");
  });
});

describe("descriptionResult — 'there was service' is a message received, not a cost", () => {
  const base = {
    stage_transitions: 0,
    won: 0,
    lost: 0,
    handoff_rate: 0,
    cost_cents: 0,
    messages_received: 0,
  };

  it("high cost and ZERO messages still says there was no service", () => {
    const t = descricaoResultado({ ...base, cost_cents: 1200, handoff_rate: 0.5 });
    expect(t).toContain("There was no activity in this period, so the zeros below mean \"nothing happened,\" not \"it went badly.\" Change the dates above to a period with activity.");
  });

  it("a message received is enough for the normal description", () => {
    const t = descricaoResultado({ ...base, messages_received: 1 });
    expect(t).not.toContain("Não houve atendimento");
    expect(t).toContain("To see if it improved, change the dates above and compare with the previous month.");
  });
});

describe("aggregateEvolution exposes the exact fact in the payload", () => {
  const empty: EvolutionInput = {
    range: { from: new Date("2026-01-01T00:00:00Z"), to: new Date("2026-01-02T00:00:00Z") },
    memoryEntries: [],
    proposalsApplied: [],
    skillInstalls: [],
    skillActivations: [],
    routerDecisions: [],
    knowledgeSearches: [],
    stageTransitions: [],
    costCents: 0,
    inboundCount: 0,
    handoffCount: 0,
    pipelines: [],
  };

  it("messages_received comes from inboundCount, not any substitute", () => {
    expect(aggregateEvolution({ ...empty, inboundCount: 42, costCents: 999 }).outcome.messages_received).toBe(42);
    expect(aggregateEvolution({ ...empty, costCents: 999 }).outcome.messages_received).toBe(0);
  });

  it("pipelines_evaluated distinguishes 'all mapped' from 'no pipeline'", () => {
    expect(aggregateEvolution(empty).gaps.pipelines_evaluated).toBe(0);
    const withPipeline = aggregateEvolution({
      ...empty,
      pipelines: [{ name: "Clínica", hints: ["new", "contacted", "qualifying", "qualified", "negotiating", "won", "lost"] }],
    });
    expect(withPipeline.gaps.pipelines_evaluated).toBe(1);
    expect(withPipeline.gaps.unmapped_agent_steps).toEqual([]);
  });
});

describe("taxaDeAjuda — zero has to be real zero", () => {
  it("real zero is 0", () => {
    expect(taxaDeAjuda(0)).toBe("0");
  });

  it("1 order in 5,000 messages does NOT become 0", () => {


    expect(taxaDeAjuda(1 / 5000)).toBe("less than 0.1 per 100");
  });

  it("above 0.1 shows the number", () => {
    expect(taxaDeAjuda(0.059)).toBe("5,9 per 100");
  });
});
