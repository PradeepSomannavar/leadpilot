import { describe, it, expect } from "vitest";

import {
  buildCardInput,
  resolveCardState,
  coolingLabel,
  stageAgeLabel,
  type CardInput,
} from "./card-state";

const base: CardInput = {
  id: "l-1",
  title: "Clínica Vitalis — implantes",
  valueCents: 1_240_000,
  currency: "BRL",
  owner: { kind: "user", name: "Maria Silva", agentVersion: null },
  stageName: "Negociação",
  hoursInStage: 5,
  isCooling: false,
  tags: [],
};

describe("resolveCardState — strict precedence", () => {
  it("no signals: normal, neutral border, reserved slot remains", () => {
    expect(resolveCardState(base)).toEqual({
      kind: "normal",
      border: "neutral",
      slot: { type: "idle" },
      showStageAge: true,
    });
  });

  it("score: meter, still neutral — number is not an alarm", () => {
    expect(resolveCardState({ ...base, probability: 72, band: "quente" as const })).toEqual({
      kind: "normal",
      border: "neutral",
      slot: { type: "meter", probability: 72, band: "quente", reason: "", factors: [] },
      showStageAge: true,
    });
  });



  it("cooling: slot shows time, footer hides number", () => {
    expect(resolveCardState({ ...base, isCooling: true }).showStageAge).toBe(false);
  });

  it("waiting and normal: footer retains clock", () => {
    expect(resolveCardState({ ...base, nextAction: { label: "Turn on" } }).showStageAge).toBe(true);
    expect(resolveCardState({ ...base, probability: 10, band: "frio" as const }).showStageAge).toBe(true);
    expect(resolveCardState(base).showStageAge).toBe(true);
  });

  it("cooling AND waiting: upper slot wins and clock returns", () => {


    const r = resolveCardState({ ...base, isCooling: true, nextAction: { label: "Turn on" } });
    expect(r.kind).toBe("awaiting");
    expect(r.showStageAge).toBe(true);
  });

  it("cooling overrides score", () => {
    const r = resolveCardState({ ...base, probability: 72, band: "quente" as const, isCooling: true, hoursInStage: 144 });
    expect(r.kind).toBe("cooling");
    expect(r.border).toBe("warning");
    expect(r.slot).toEqual({ type: "cooling", label: "No response for 6 days" });
  });

  it("awaiting decision overrides cooling AND score (briefing scenario 24)", () => {
    const r = resolveCardState({
      ...base,
      probability: 72,
      band: "quente" as const,
      isCooling: true,
      hoursInStage: 144,
      nextAction: { label: "Enviar proposta" },
    });
    expect(r.kind).toBe("awaiting");
    expect(r.border).toBe("accent");
    expect(r.slot).toEqual({ type: "awaiting", label: "Enviar proposta" });
  });

  it("never accumulates: always ONE slot", () => {
    const filled = resolveCardState({
      ...base,
      probability: 72,
      band: "quente" as const,
      isCooling: true,
      nextAction: { label: "Turn on" },
    });
    expect(Object.keys(filled.slot)).toHaveLength(2);
    expect(filled.slot.type).toBe("awaiting");
  });

  it("empty next action does not count as pending decision", () => {
    expect(resolveCardState({ ...base, nextAction: { label: "" } }).kind).toBe("normal");
    expect(resolveCardState({ ...base, nextAction: null }).kind).toBe("normal");
  });

  it("probability is clamped to 0-100 and rounded", () => {
    const above = resolveCardState({ ...base, probability: 120.6, band: "quente" as const }).slot;
    const below = resolveCardState({ ...base, probability: -5, band: "frio" as const }).slot;
    expect(above).toEqual({ type: "meter", probability: 100, band: "quente", reason: "", factors: [] });
    expect(below).toEqual({ type: "meter", probability: 0, band: "frio", reason: "", factors: [] });
  });

  it("probability 0 is a value, not missing", () => {
    expect(resolveCardState({ ...base, probability: 0, band: "frio" as const }).slot).toEqual({
      type: "meter",
      probability: 0,
      band: "frio",
      reason: "",
      factors: [],
    });
  });
});

describe("time labels", () => {
  it("coolingLabel: hours become days after 48h", () => {
    expect(coolingLabel(6)).toBe("No response for 6h");
    expect(coolingLabel(144)).toBe("No response for 6 days");
    expect(coolingLabel(0.5)).toBe("No response");
    expect(coolingLabel(null)).toBe("No response");
  });

  it("stageAgeLabel: compact enough for the footer", () => {
    expect(stageAgeLabel(72)).toBe("3d");
    expect(stageAgeLabel(5)).toBe("5h");
    expect(stageAgeLabel(0.2)).toBe("now");
    expect(stageAgeLabel(null)).toBe("");
  });
});

describe("buildCardInput · stage clock", () => {
  const NOW = new Date("2026-09-27T12:00:00.000Z");
  const TIME = 3_600_000;

  function lead(over: Record<string, unknown> = {}) {
    return {
      id: "l-1",
      title: "Clínica Vitalis",
      value_cents: 1_240_000,
      currency: "BRL",
      tags: [],
      owner_kind: "user",
      owner_user_id: "u-1",
      owner_agent_id: null,
      owner_agent: null,
      next_action: null,
      score: null,
      created_at: "2026-09-01T12:00:00.000Z",


      stage_changed_at: "2026-09-20T12:00:00.000Z",
      ...over,
    } as unknown as Parameters<typeof buildCardInput>[0];
  }

  const opts = { stageName: "Negociação", ownerNames: undefined, now: NOW };


  it("measures stage by stage_changed_at; last_activity_at does NOT reset clock", () => {
    const card = buildCardInput(
      lead({
        stage_changed_at: new Date(NOW.getTime() - 9 * 24 * TIME).toISOString(),


        last_activity_at: NOW.toISOString(),
      }),
      opts,
    );

    expect(card.hoursInStage).toBeCloseTo(216, 5);
  });



  it("old activity gives SAME value: only stage column decides", () => {
    const withActivityOld = buildCardInput(
      lead({
        stage_changed_at: new Date(NOW.getTime() - 9 * 24 * TIME).toISOString(),
        last_activity_at: new Date(NOW.getTime() - 30 * 24 * TIME).toISOString(),
      }),
      opts,
    );
    expect(withActivityOld.hoursInStage).toBeCloseTo(216, 5);
  });

  it("newly moved lead shows ~0h even with an old conversation", () => {
    const card = buildCardInput(
      lead({
        stage_changed_at: new Date(NOW.getTime() - 20 * 60_000).toISOString(),
        last_activity_at: new Date(NOW.getTime() - 12 * 24 * TIME).toISOString(),
      }),
      opts,
    );


    expect(card.hoursInStage).toBeCloseTo(0.3333, 3);
    expect(stageAgeLabel(card.hoursInStage)).toBe("now");
  });

  it("missing timestamp falls back to created_at, never last_activity_at", () => {
    const card = buildCardInput(
      lead({
        stage_changed_at: null,
        last_activity_at: NOW.toISOString(),
      }),
      opts,
    );

    expect(card.hoursInStage).toBeCloseTo(26 * 24, 5);
  });

  it("never negative: future timestamp does not produce negative age", () => {
    const card = buildCardInput(
      lead({ stage_changed_at: new Date(NOW.getTime() + 5 * TIME).toISOString() }),
      opts,
    );
    expect(card.hoursInStage).toBe(0);
  });
});

describe("resolveCardState · resumption proposal", () => {
  const base = {
    id: "l1",
    title: "t",
    valueCents: null,
    currency: null,
    owner: { kind: null, name: null, agentVersion: null },
    stageName: "s",
    hoursInStage: 80,
    isCooling: true,
  } as unknown as CardInput;

  const proposal = { proposalId: "p1", expiresAt: "2026-07-26T12:00:00Z" };

  it("live proposal REPLACES cooling: information is not permission to act", () => {
    const s = resolveCardState({ ...base, reactivation: proposal });
    expect(s.slot.type).toBe("reactivation");


    expect(s.border).toBe("warning");
  });

  it("but LOSES to the agent's next action: scenario 24 still applies", () => {
    const s = resolveCardState({
      ...base,
      reactivation: proposal,
      nextAction: { label: "Enviar proposta" },
    });
    expect(s.slot.type).toBe("awaiting");
  });

  it("without live proposal, returns to usual cooling", () => {
    expect(resolveCardState(base).slot.type).toBe("cooling");
  });

  it("live proposal on a deal that is NOT cold still appears", () => {
    const s = resolveCardState({ ...base, isCooling: false, reactivation: proposal });
    expect(s.slot.type).toBe("reactivation");
  });

  it("deadline reaches the slot: card must say how much time remains", () => {
    const s = resolveCardState({ ...base, reactivation: proposal });
    expect(s.slot.type === "reactivation" && s.slot.expiresAt).toBe(proposal.expiresAt);
  });
});
